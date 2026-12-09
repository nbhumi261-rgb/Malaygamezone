const express = require('express');
const cors = require('cors');
const { query, run, get, withTransaction } = require('./database');
const crypto = require('crypto');
const path = require('path');
const { completeCheckout } = require('./checkout');
const { calculateSessionChargeUpdate } = require('./sessionCharges');
const {
    getGameBreakdown,
    addExtensionToCurrentGame
} = require('./gameBreakdown');

const app = express();
app.use(cors());
app.use(express.json());

// Serve static files from the React frontend app
app.use(express.static(path.join(__dirname, '../frontend/dist')));

const PORT = 3001;

const generateUUID = () => {
    if (typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    // Backward compatibility for Node.js < 14.17.0 (like v13.14.0 on Windows 7)
    return crypto.randomBytes(16).toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
};

const getLocalISOString = () => {
    const tzOffset = (new Date()).getTimezoneOffset() * 60000;
    return (new Date(Date.now() - tzOffset)).toISOString().slice(0, -1);
};

// Specific Logic Task: Calculate Price Function
function calculatePrice(durationInMinutes, hourlyRate, minChargeMinutes = 0) {
    const effectiveMinutes = Math.max(durationInMinutes, minChargeMinutes);
    const price = (effectiveMinutes / 60) * hourlyRate;
    return Number(price.toFixed(2));
}

async function findOrCreatePlayer(nameValue, phoneValue) {
    const name = (nameValue || '').trim();
    const phone = (phoneValue || '').trim();
    if (!name || /^(guest|walk-in)$/i.test(name)) return null;

    let player = await get(
        "SELECT id FROM players WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND TRIM(COALESCE(phone, '')) = ? LIMIT 1",
        [name, phone]
    );
    if (player) return player.id;

    const id = generateUUID();
    const timestamp = getLocalISOString();
    await run(
        "INSERT INTO players (id, name, phone, joinedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
        [id, name, phone, timestamp.slice(0, 10), timestamp, timestamp]
    );
    return id;
}

app.get('/api/players', async (req, res) => {
    try {
        const players = await query('SELECT * FROM players ORDER BY LOWER(name) ASC');
        res.json(players);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/players/:id/invoices', async (req, res) => {
    try {
        const invoices = await query(
            'SELECT * FROM invoices WHERE playerId = ? ORDER BY invoiceDate DESC',
            [req.params.id]
        );
        res.json(invoices.map(invoice => ({
            ...invoice,
            ...JSON.parse(invoice.snapshot)
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/invoices/:id', async (req, res) => {
    try {
        const invoice = await get('SELECT * FROM invoices WHERE id = ?', [req.params.id]);
        if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
        res.json({ ...invoice, ...JSON.parse(invoice.snapshot) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/sessions/:id/invoice', async (req, res) => {
    try {
        const invoice = await get('SELECT * FROM invoices WHERE sessionId = ?', [req.params.id]);
        if (!invoice) return res.status(404).json({ error: 'Invoice not found for this session.' });
        res.json({ ...invoice, ...JSON.parse(invoice.snapshot) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/players', async (req, res) => {
    const { name, photoUrl = '', phone = '', email = '', team = '', joinedAt = '', notes = '' } = req.body;
    if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Player name is required.' });
    }
    try {
        const duplicate = await get(
            "SELECT id FROM players WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND TRIM(COALESCE(phone, '')) = ? LIMIT 1",
            [name.trim(), (phone || '').trim()]
        );
        if (duplicate) return res.status(409).json({ error: 'A player with this name and phone already exists.' });
        const id = generateUUID();
        const timestamp = getLocalISOString();
        await run(
            'INSERT INTO players (id, name, photoUrl, phone, email, team, joinedAt, notes, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [id, name.trim(), photoUrl, phone, email, team, joinedAt, notes, timestamp, timestamp]
        );
        res.status(201).json({ success: true, id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/players/:id', async (req, res) => {
    const { id } = req.params;
    const { name, photoUrl = '', phone = '', email = '', team = '', joinedAt = '', notes = '' } = req.body;
    if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Player name is required.' });
    }
    try {
        const duplicate = await get(
            "SELECT id FROM players WHERE id != ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) AND TRIM(COALESCE(phone, '')) = ? LIMIT 1",
            [id, name.trim(), (phone || '').trim()]
        );
        if (duplicate) return res.status(409).json({ error: 'Another player already has this name and phone.' });
        const result = await run(
            'UPDATE players SET name = ?, photoUrl = ?, phone = ?, email = ?, team = ?, joinedAt = ?, notes = ?, updatedAt = ? WHERE id = ?',
            [name.trim(), photoUrl, phone, email, team, joinedAt, notes, getLocalISOString(), id]
        );
        if (!result.changes) return res.status(404).json({ error: 'Player not found.' });
        await run('UPDATE sessions SET playerName = ?, playerPhone = ? WHERE playerId = ?', [name.trim(), phone, id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all stations (with active session if any)
app.get('/api/stations', async (req, res) => {
    try {
        const stations = await query('SELECT * FROM stations');
        const activeSessions = await query(`
            SELECT s.*, a.name AS activityName 
            FROM sessions s
            LEFT JOIN activities a ON s.activityId = a.id
            WHERE s.status IN ('active', 'paused')
            ORDER BY s.startTime ASC
        `);

        const sessionsMap = {};
        activeSessions.forEach(s => {
            sessionsMap[s.stationId] = s;
        });

        const result = stations.map(st => ({
            ...st,
            activeSession: sessionsMap[st.id] || null
        }));

        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add Station
app.post('/api/stations', async (req, res) => {
    const { name, type } = req.body;
    try {
        const id = generateUUID();
        await run("INSERT INTO stations (id, name, type, isOccupied) VALUES (?, ?, ?, 0)", [id, name, type]);
        res.json({ success: true, id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Remove Station
app.delete('/api/stations/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const station = await get('SELECT * FROM stations WHERE id = ?', [id]);
        if (!station) return res.status(404).json({ error: 'Station not found' });
        if (station.isOccupied) return res.status(400).json({ error: 'Cannot remove an occupied station' });

        await run("DELETE FROM stations WHERE id = ?", [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all activities (pricing config)
app.get('/api/activities', async (req, res) => {
    try {
        const activities = await query('SELECT * FROM activities');
        res.json(activities);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Start Session
app.post('/api/sessions/start', async (req, res) => {
    const { stationId, activityId, playerName, playerPhone } = req.body;
    try {
        const station = await get('SELECT * FROM stations WHERE id = ?', [stationId]);
        if (!station) return res.status(404).json({ error: 'Station not found' });
        if (station.isOccupied) return res.status(400).json({ error: 'Station already occupied' });

        const activity = await get('SELECT * FROM activities WHERE id = ?', [activityId]);
        if (!activity) return res.status(404).json({ error: 'Activity not found' });

        const sessionId = generateUUID();
        const startTime = getLocalISOString();
        const normalizedPlayerName = String(playerName || '').trim() || 'Guest Player';
        const normalizedPlayerPhone = String(playerPhone || '').trim();
        const playerId = await findOrCreatePlayer(normalizedPlayerName, normalizedPlayerPhone);

        let bdRow = await get("SELECT value FROM settings WHERE key = 'currentBusinessDate'");
        let businessDate = bdRow ? bdRow.value : startTime.split('T')[0];

        await run(
            "UPDATE sessions SET status = 'completed', endTime = ? WHERE stationId = ? AND status IN ('active', 'paused')",
            [startTime, stationId]
        );

        await run(
            "INSERT INTO sessions (id, stationId, activityId, playerId, playerName, playerPhone, plannedDuration, startTime, totalCost, status, businessDate, gameBreakdown) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)",
            [
                sessionId,
                stationId,
                activityId,
                playerId,
                normalizedPlayerName,
                normalizedPlayerPhone,
                activity.durationMinutes,
                startTime,
                activity.price,
                businessDate,
                JSON.stringify([{ activityId, name: activity.name, amount: Number(activity.price), durationMinutes: 0 }])
            ]
        );

        await run("UPDATE stations SET isOccupied = 1 WHERE id = ?", [stationId]);

        res.json({ success: true, sessionId, startTime });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Extend Session
app.post('/api/sessions/extend', async (req, res) => {
    const { stationId, addedMinutes, addedCost } = req.body;
    try {
        if (addedMinutes === undefined || isNaN(Number(addedMinutes)) || addedCost === undefined || isNaN(Number(addedCost))) {
            return res.status(400).json({ error: 'Valid addedMinutes and addedCost are required.' });
        }
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status IN ('active', 'paused')", [stationId]);
        if (!session) return res.status(400).json({ error: 'No active session for this station' });

        const newDuration = (session.plannedDuration || 0) + Number(addedMinutes);
        const newCost = (session.totalCost || 0) + Number(addedCost);
        const currentActivity = await get('SELECT name FROM activities WHERE id = ?', [session.activityId]);
        const gameBreakdown = addExtensionToCurrentGame(
            getGameBreakdown(session, currentActivity?.name || session.activityId),
            Number(addedCost)
        );

        if (session.paymentMethod === 'unpaid') {
            await run(
                "UPDATE sessions SET plannedDuration = ?, totalCost = ?, unpaidAmount = ?, gameBreakdown = ? WHERE id = ?",
                [newDuration, newCost, newCost, JSON.stringify(gameBreakdown), session.id]
            );
        } else {
            await run(
                "UPDATE sessions SET plannedDuration = ?, totalCost = ?, gameBreakdown = ? WHERE id = ?",
                [newDuration, newCost, JSON.stringify(gameBreakdown), session.id]
            );
        }

        res.json({ success: true, newDuration, newCost });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add/Switch Game (play a different game on the same station without ending the occupation;
// any time played past the current game's planned duration is deducted from the new game's time)
app.post('/api/sessions/add-game', async (req, res) => {
    const { stationId, newActivityId } = req.body;
    try {
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status IN ('active', 'paused')", [stationId]);
        if (!session) return res.status(400).json({ error: 'No active session for this station' });

        const newActivity = await get("SELECT * FROM activities WHERE id = ?", [newActivityId]);
        if (!newActivity) return res.status(404).json({ error: 'Activity not found' });

        const oldActivity = await get("SELECT * FROM activities WHERE id = ?", [session.activityId]);

        const nowStr = getLocalISOString();
        const start = new Date(session.startTime);
        let elapsedMinutes;
        if (session.status === 'paused') {
            const pausedAt = new Date(session.endTime);
            elapsedMinutes = Math.max(0, (pausedAt - start) / 1000 / 60);
        } else {
            elapsedMinutes = Math.max(0, (new Date(nowStr) - start) / 1000 / 60);
        }

        const overageMinutes = Math.max(0, elapsedMinutes - (session.plannedDuration || 0));
        const newPlannedDuration = Math.round(Math.max(0, newActivity.durationMinutes - overageMinutes));
        const newTotalCost = (session.totalCost || 0) + newActivity.price;
        const gameBreakdown = getGameBreakdown(session, oldActivity ? oldActivity.name : session.activityId);
        if (gameBreakdown.length) {
            gameBreakdown[gameBreakdown.length - 1].durationMinutes = Number(elapsedMinutes.toFixed(2));
        }
        gameBreakdown.push({
            activityId: newActivity.id,
            name: newActivity.name,
            amount: Number(newActivity.price),
            durationMinutes: 0
        });
        const logEntry = `${oldActivity ? oldActivity.name : session.activityId} (${Math.round(elapsedMinutes)}m)`;
        const newLog = session.activityLog ? `${session.activityLog}, ${logEntry}` : logEntry;

        if (session.paymentMethod === 'unpaid') {
            await run(
                "UPDATE sessions SET activityId = ?, startTime = ?, endTime = NULL, plannedDuration = ?, totalCost = ?, unpaidAmount = ?, status = 'active', activityLog = ?, gameBreakdown = ? WHERE id = ?",
                [newActivityId, nowStr, newPlannedDuration, newTotalCost, newTotalCost, newLog, JSON.stringify(gameBreakdown), session.id]
            );
        } else {
            await run(
                "UPDATE sessions SET activityId = ?, startTime = ?, endTime = NULL, plannedDuration = ?, totalCost = ?, status = 'active', activityLog = ?, gameBreakdown = ? WHERE id = ?",
                [newActivityId, nowStr, newPlannedDuration, newTotalCost, newLog, JSON.stringify(gameBreakdown), session.id]
            );
        }

        res.json({ success: true, newPlannedDuration, newTotalCost, overageMinutes: Number(overageMinutes.toFixed(2)) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Cancel Session
app.post('/api/sessions/cancel', async (req, res) => {
    const { stationId } = req.body;
    try {
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status IN ('active', 'paused')", [stationId]);
        if (!session) return res.status(400).json({ error: 'No active session for this station' });

        await run("UPDATE sessions SET status = 'cancelled' WHERE id = ?", [session.id]);
        await run("UPDATE stations SET isOccupied = 0 WHERE id = ?", [stationId]);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Cost (Generic by ID)
app.post('/api/sessions/:id/update-charges', async (req, res) => {
    try {
        const result = await withTransaction(async ({ get: transactionGet, run: transactionRun }) => {
            const session = await transactionGet(
                `SELECT s.*, a.name AS activityName
                 FROM sessions s LEFT JOIN activities a ON s.activityId = a.id
                 WHERE s.id = ?`,
                [req.params.id]
            );
            if (!session) {
                const error = new Error('Session not found.');
                error.statusCode = 404;
                throw error;
            }
            if (session.status !== 'completed') {
                const error = new Error('Only completed sessions can have their charges edited.');
                error.statusCode = 409;
                throw error;
            }

            const update = calculateSessionChargeUpdate(session, req.body || {});
            await transactionRun(
                'UPDATE sessions SET totalCost = ?, cafeteriaCost = ?, unpaidAmount = ? WHERE id = ?',
                [update.totalCost, update.cafeAmount, update.unpaidAmount, session.id]
            );

            const invoice = await transactionGet('SELECT id, snapshot FROM invoices WHERE sessionId = ?', [session.id]);
            if (invoice) {
                const snapshot = JSON.parse(invoice.snapshot);
                snapshot.charges = update.charges;
                snapshot.subtotal = update.totalCost;
                snapshot.discount = 0;
                snapshot.tax = 0;
                snapshot.total = update.totalCost;
                snapshot.paidAmount = update.paidAmount;
                snapshot.balanceDue = update.unpaidAmount;
                snapshot.paymentStatus = update.paymentStatus;
                if (snapshot.session) snapshot.session.itemsSummary = session.itemsSummary || '';
                await transactionRun(
                    'UPDATE invoices SET total = ?, paymentStatus = ?, snapshot = ? WHERE id = ?',
                    [update.totalCost, update.paymentStatus, JSON.stringify(snapshot), invoice.id]
                );
            }
            return { success: true, ...update };
        });
        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

app.post('/api/sessions/:id/update-cost', async (req, res) => {
    const { id } = req.params;
    const { newCost } = req.body;
    try {
        if (newCost === undefined || isNaN(Number(newCost))) {
            return res.status(400).json({ error: 'Valid newCost is required.' });
        }
        const session = await get("SELECT * FROM sessions WHERE id = ?", [id]);
        if (!session) return res.status(404).json({ error: 'Session not found' });

        if (session.paymentMethod === 'unpaid') {
            await run("UPDATE sessions SET totalCost = ?, unpaidAmount = ? WHERE id = ?", [Number(newCost), Number(newCost), id]);
        } else {
            await run("UPDATE sessions SET totalCost = ? WHERE id = ?", [Number(newCost), id]);
        }
        res.json({ success: true, newCost: Number(newCost) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete Session
app.delete('/api/sessions/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const session = await get("SELECT * FROM sessions WHERE id = ?", [id]);
        await run("DELETE FROM sessions WHERE id = ?", [id]);
        if (session && (session.status === 'active' || session.status === 'paused')) {
            await run("UPDATE stations SET isOccupied = 0 WHERE id = ?", [session.stationId]);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Cost (Legacy for active by stationId - keeping for compatibility if needed, but the above is better)
app.post('/api/sessions/update-cost', async (req, res) => {
    const { stationId, newCost } = req.body;
    try {
        if (newCost === undefined || isNaN(Number(newCost))) {
            return res.status(400).json({ error: 'Valid newCost is required.' });
        }
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status IN ('active', 'paused')", [stationId]);
        if (!session) return res.status(400).json({ error: 'No active session for this station' });

        if (session.paymentMethod === 'unpaid') {
            await run("UPDATE sessions SET totalCost = ?, unpaidAmount = ? WHERE id = ?", [Number(newCost), Number(newCost), session.id]);
        } else {
            await run("UPDATE sessions SET totalCost = ? WHERE id = ?", [Number(newCost), session.id]);
        }

        res.json({ success: true, newCost: Number(newCost) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Stop Session
app.post('/api/sessions/stop', async (req, res) => {
    try {
        const result = await completeCheckout(req.body || {}, { withTransaction }, { generateUUID, getLocalISOString });
        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// Pause Session
app.post('/api/sessions/pause', async (req, res) => {
    const { stationId } = req.body;
    try {
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status = 'active'", [stationId]);
        if (!session) return res.status(400).json({ error: 'No active session for this station' });

        const pausedAtStr = getLocalISOString();
        await run(
            "UPDATE sessions SET status = 'paused', endTime = ? WHERE id = ?",
            [pausedAtStr, session.id]
        );
        res.json({ success: true, pausedAt: pausedAtStr });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Resume Session
app.post('/api/sessions/resume', async (req, res) => {
    const { stationId } = req.body;
    try {
        const session = await get("SELECT * FROM sessions WHERE stationId = ? AND status = 'paused'", [stationId]);
        if (!session) return res.status(400).json({ error: 'No paused session for this station' });

        const now = new Date();
        const pausedAt = new Date(session.endTime);
        const pauseDurationMs = now.getTime() - pausedAt.getTime();
        const oldStart = new Date(session.startTime);
        const newStart = new Date(oldStart.getTime() + pauseDurationMs);

        // Use custom getLocalISOString to ensure it matches the same offset logic
        const tzOffset = newStart.getTimezoneOffset() * 60000;
        const newStartStr = (new Date(newStart.getTime() - tzOffset)).toISOString().slice(0, -1);

        await run(
            "UPDATE sessions SET status = 'active', endTime = NULL, startTime = ? WHERE id = ?",
            [newStartStr, session.id]
        );
        res.json({ success: true, newStartTime: newStartStr });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all snacks
app.get('/api/snacks', async (req, res) => {
    try {
        const snacks = await query('SELECT * FROM snacks');
        res.json(snacks);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/snacks', async (req, res) => {
    const { name, price, category } = req.body;
    if (typeof name !== 'string' || !name.trim() || !Number.isFinite(Number(price)) || Number(price) < 0 || !category) {
        return res.status(400).json({ error: 'Snack name, a valid non-negative price, and category are required.' });
    }
    try {
        const id = generateUUID();
        await run('INSERT INTO snacks (id, name, price, category) VALUES (?, ?, ?, ?)', [id, name.trim(), Number(price), category]);
        res.status(201).json({ success: true, id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/snacks/:id', async (req, res) => {
    const { id } = req.params;
    const { name, price, category } = req.body;
    if (typeof name !== 'string' || !name.trim() || !Number.isFinite(Number(price)) || Number(price) < 0 || !category) {
        return res.status(400).json({ error: 'Snack name, a valid non-negative price, and category are required.' });
    }
    try {
        const result = await run('UPDATE snacks SET name = ?, price = ?, category = ? WHERE id = ?', [name.trim(), Number(price), category, id]);
        if (!result.changes) return res.status(404).json({ error: 'Snack not found.' });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/snacks/:id', async (req, res) => {
    try {
        const result = await run('DELETE FROM snacks WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'Snack not found.' });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add snacks to an active session
app.post('/api/sessions/:id/add-snack', async (req, res) => {
    const { id } = req.params;
    const { addedCost, addedItems } = req.body;
    try {
        if (addedCost === undefined || isNaN(Number(addedCost))) {
            return res.status(400).json({ error: 'Valid addedCost is required.' });
        }
        const session = await get("SELECT * FROM sessions WHERE id = ? AND status IN ('active', 'paused')", [id]);
        if (!session) return res.status(400).json({ error: 'Active session not found' });

        const newCost = (session.totalCost || 0) + Number(addedCost);
        const newSummary = session.itemsSummary ? `${session.itemsSummary}, ${addedItems}` : addedItems;
        const newCafeCost = (session.cafeteriaCost || 0) + Number(addedCost);

        if (session.paymentMethod === 'unpaid') {
            await run(
                "UPDATE sessions SET totalCost = ?, unpaidAmount = ?, itemsSummary = ?, cafeteriaCost = ? WHERE id = ?",
                [newCost, newCost, newSummary, newCafeCost, id]
            );
        } else {
            await run(
                "UPDATE sessions SET totalCost = ?, itemsSummary = ?, cafeteriaCost = ? WHERE id = ?",
                [newCost, newSummary, newCafeCost, id]
            );
        }

        res.json({ success: true, newCost, newSummary });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Standalone order (treated as a completed session on the Cafeteria station)
app.post('/api/orders/standalone', async (req, res) => {
    const { playerName, playerPhone, totalCost, itemsSummary, paymentMethod, unpaidAmount } = req.body;
    try {
        const sessionId = generateUUID();
        const startTime = getLocalISOString();
        const playerId = await findOrCreatePlayer(playerName, playerPhone);

        let bdRow = await get("SELECT value FROM settings WHERE key = 'currentBusinessDate'");
        let businessDate = bdRow ? bdRow.value : startTime.split('T')[0];

        await run(
            "INSERT INTO sessions (id, stationId, activityId, playerId, playerName, playerPhone, plannedDuration, startTime, endTime, durationMinutes, totalCost, status, itemsSummary, businessDate, paymentMethod, unpaidAmount, cafeteriaCost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?)",
            [sessionId, 'cafe', 'a_snack', playerId, playerName || 'Walk-in', playerPhone || '', 0, startTime, startTime, 0, totalCost, itemsSummary, businessDate, paymentMethod || 'cash', unpaidAmount || 0, totalCost]
        );

        res.json({ success: true, sessionId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Session Player Name
app.post('/api/sessions/:id/update-name', async (req, res) => {
    const { id } = req.params;
    const { newName, newPhone } = req.body;
    try {
        const playerId = await findOrCreatePlayer(newName, newPhone);
        if (newPhone !== undefined) {
            await run("UPDATE sessions SET playerId = ?, playerName = ?, playerPhone = ? WHERE id = ?", [playerId, newName, newPhone, id]);
        } else {
            await run("UPDATE sessions SET playerId = ?, playerName = ? WHERE id = ?", [playerId, newName, id]);
        }
        res.json({ success: true, newName, newPhone });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Session Items Summary
app.post('/api/sessions/:id/update-items', async (req, res) => {
    const { id } = req.params;
    const { newItems, newTotalCost, newCafeCost } = req.body;
    try {
        if (newTotalCost !== undefined) {
            if (isNaN(Number(newTotalCost))) {
                return res.status(400).json({ error: 'Valid newTotalCost is required.' });
            }
            if (newCafeCost !== undefined && isNaN(Number(newCafeCost))) {
                return res.status(400).json({ error: 'Valid newCafeCost is required.' });
            }
            const session = await get("SELECT * FROM sessions WHERE id = ?", [id]);
            if (session && session.paymentMethod === 'unpaid') {
                await run("UPDATE sessions SET itemsSummary = ?, totalCost = ?, unpaidAmount = ?, cafeteriaCost = ? WHERE id = ?", [newItems, newTotalCost, newTotalCost, newCafeCost, id]);
            } else {
                await run("UPDATE sessions SET itemsSummary = ?, totalCost = ?, cafeteriaCost = ? WHERE id = ?", [newItems, newTotalCost, newCafeCost, id]);
            }
            res.json({ success: true, newItems, newTotalCost });
        } else {
            await run("UPDATE sessions SET itemsSummary = ? WHERE id = ?", [newItems, id]);
            res.json({ success: true, newItems });
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Session Payment Method
app.post('/api/sessions/:id/update-payment', async (req, res) => {
    const { id } = req.params;
    const { newPaymentMethod } = req.body;
    try {
        if (!['cash', 'gpay', 'unpaid'].includes(newPaymentMethod)) {
            return res.status(400).json({ error: 'Choose cash, GPay, or unpaid as the payment method.' });
        }
        const session = await get("SELECT * FROM sessions WHERE id = ?", [id]);
        if (!session) return res.status(404).json({ error: 'Session not found' });

        const unpaidAmount = newPaymentMethod === 'unpaid' ? (session.totalCost || 0) : 0;
        await run("UPDATE sessions SET paymentMethod = ?, unpaidAmount = ? WHERE id = ?", [newPaymentMethod, unpaidAmount, id]);
        const invoice = await get('SELECT id, snapshot FROM invoices WHERE sessionId = ?', [id]);
        if (invoice) {
            const snapshot = JSON.parse(invoice.snapshot);
            snapshot.paymentMethod = newPaymentMethod;
            snapshot.balanceDue = unpaidAmount;
            snapshot.paidAmount = Math.max(0, Number(snapshot.total || 0) - unpaidAmount);
            snapshot.paymentStatus = unpaidAmount === 0
                ? 'paid'
                : snapshot.paidAmount > 0 ? 'partially paid' : 'unpaid';
            await run('UPDATE invoices SET paymentStatus = ?, snapshot = ? WHERE id = ?', [
                snapshot.paymentStatus,
                JSON.stringify(snapshot),
                invoice.id
            ]);
        }
        res.json({ success: true, newPaymentMethod });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get Business Date
app.get('/api/settings/business-date', async (req, res) => {
    try {
        let row = await get("SELECT value FROM settings WHERE key = 'currentBusinessDate'");
        if (!row) {
            const today = getLocalISOString().split('T')[0];
            await run("INSERT INTO settings (key, value) VALUES ('currentBusinessDate', ?)", [today]);
            row = { value: today };
        }
        res.json({ businessDate: row.value });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Close Day (Advance Business Date)
app.post('/api/settings/close-day', async (req, res) => {
    try {
        const newDate = getLocalISOString().split('T')[0];
        const row = await get("SELECT value FROM settings WHERE key = 'currentBusinessDate'");
        if (row) {
            await run("UPDATE settings SET value = ? WHERE key = 'currentBusinessDate'", [newDate]);
        } else {
            await run("INSERT INTO settings (key, value) VALUES ('currentBusinessDate', ?)", [newDate]);
        }
        res.json({ success: true, businessDate: newDate });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


// Add or remove money from All-Time Revenue (Manual Adjustment)
app.post('/api/settings/all-time-revenue', async (req, res) => {
    const { action, amount, description } = req.body;
    try {
        if (!action || !['add', 'remove'].includes(action)) {
            return res.status(400).json({ error: 'Action must be "add" or "remove".' });
        }
        if (amount === undefined || isNaN(Number(amount)) || Number(amount) <= 0) {
            return res.status(400).json({ error: 'Valid positive amount is required.' });
        }

        const adjustmentAmount = action === 'add' ? Number(amount) : -Number(amount);

        const allCompletedSessions = await query(`
            SELECT totalCost, unpaidAmount, paymentMethod FROM sessions WHERE status = 'completed'
        `);
        const allExpenses = await query("SELECT amount FROM cafeteria_expenses");

        const allTimeGrossRevenue = allCompletedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum;
            return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
        }, 0);
        const allTimeExpenses = allExpenses.reduce((sum, e) => sum + e.amount, 0);
        const calculatedAllTimeRevenue = allTimeGrossRevenue - allTimeExpenses;

        const adjRow = await get("SELECT SUM(amount) AS totalAdjustment FROM revenue_history");
        const allTimeRevenueAdjustment = adjRow && adjRow.totalAdjustment ? Number(adjRow.totalAdjustment) : 0;
        const currentAllTimeRevenue = calculatedAllTimeRevenue + allTimeRevenueAdjustment;
        const newValue = currentAllTimeRevenue + adjustmentAmount;

        // Insert into revenue_history log
        const id = generateUUID();
        const timestamp = getLocalISOString();
        await run(
            "INSERT INTO revenue_history (id, timestamp, amount, newValue, description) VALUES (?, ?, ?, ?, ?)",
            [id, timestamp, adjustmentAmount, newValue, description || (action === 'add' ? 'Manual Addition' : 'Manual Removal')]
        );

        res.json({ success: true, allTimeRevenue: newValue, adjustment: adjustmentAmount });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update an individual manual adjustment history record
app.post('/api/settings/revenue-history/:id', async (req, res) => {
    const { id } = req.params;
    const { amount, description } = req.body;
    try {
        if (amount === undefined || isNaN(Number(amount))) {
            return res.status(400).json({ error: 'Valid amount is required.' });
        }
        
        // Fetch existing history item to recalculate newValue if needed
        const item = await get("SELECT * FROM revenue_history WHERE id = ?", [id]);
        if (!item) {
            return res.status(404).json({ error: 'History item not found.' });
        }

        await run(
            "UPDATE revenue_history SET amount = ?, description = ? WHERE id = ?",
            [Number(amount), description || '', id]
        );

        const allCompletedSessions = await query(`
            SELECT totalCost, unpaidAmount, paymentMethod FROM sessions WHERE status = 'completed'
        `);
        const allExpenses = await query("SELECT amount FROM cafeteria_expenses");

        const allTimeGrossRevenue = allCompletedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum;
            return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
        }, 0);
        const allTimeExpenses = allExpenses.reduce((sum, e) => sum + e.amount, 0);
        const calculatedAllTimeRevenue = allTimeGrossRevenue - allTimeExpenses;

        const historyRows = await query("SELECT * FROM revenue_history ORDER BY timestamp ASC");
        let runningTotal = calculatedAllTimeRevenue;
        for (const row of historyRows) {
            runningTotal += row.amount;
            await run("UPDATE revenue_history SET newValue = ? WHERE id = ?", [runningTotal, row.id]);
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete an individual manual adjustment history record
app.delete('/api/settings/revenue-history/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await run("DELETE FROM revenue_history WHERE id = ?", [id]);

        const allCompletedSessions = await query(`
            SELECT totalCost, unpaidAmount, paymentMethod FROM sessions WHERE status = 'completed'
        `);
        const allExpenses = await query("SELECT amount FROM cafeteria_expenses");

        const allTimeGrossRevenue = allCompletedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum;
            return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
        }, 0);
        const allTimeExpenses = allExpenses.reduce((sum, e) => sum + e.amount, 0);
        const calculatedAllTimeRevenue = allTimeGrossRevenue - allTimeExpenses;

        const historyRows = await query("SELECT * FROM revenue_history ORDER BY timestamp ASC");
        let runningTotal = calculatedAllTimeRevenue;
        for (const row of historyRows) {
            runningTotal += row.amount;
            await run("UPDATE revenue_history SET newValue = ? WHERE id = ?", [runningTotal, row.id]);
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Analytics
app.get('/api/analytics', async (req, res) => {
    try {
        const queryDate = req.query.date || getLocalISOString().split('T')[0]; // YYYY-MM-DD

        const completedSessions = await query(`
            SELECT s.*, a.name AS activityName 
            FROM sessions s
            LEFT JOIN activities a ON s.activityId = a.id
            WHERE s.status = 'completed' AND s.businessDate = ? 
            ORDER BY s.endTime ASC
        `, [queryDate]);
        const allCompletedSessions = await query(
            "SELECT totalCost, unpaidAmount, paymentMethod FROM sessions WHERE status = 'completed'"
        );
        const expenses = await query("SELECT * FROM cafeteria_expenses WHERE businessDate = ?", [queryDate]);

        const grossTotalRevenue = completedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum;
            return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
        }, 0);
        
        const grossCashRevenue = completedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'cash') return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
            return sum;
        }, 0);
        
        const grossGpayRevenue = completedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'gpay') return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
            return sum;
        }, 0);
        
        const unpaidRevenue = completedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum + (s.totalCost || 0);
            return sum + (s.unpaidAmount || 0);
        }, 0);
        const allTimeUnpaid = allCompletedSessions.reduce((sum, s) => {
            const totalCost = Math.max(0, Number(s.totalCost) || 0);
            const outstanding = s.paymentMethod === 'unpaid'
                ? totalCost
                : Math.max(0, Number(s.unpaidAmount) || 0);
            return sum + Math.min(totalCost, outstanding);
        }, 0);

        const totalSessions = completedSessions.length;

        const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
        const cashExpenses = expenses.filter(e => e.paymentMethod === 'cash').reduce((sum, e) => sum + e.amount, 0);
        const gpayExpenses = expenses.filter(e => e.paymentMethod === 'gpay').reduce((sum, e) => sum + e.amount, 0);

        // Fetch snacks to map prices for dynamic split calculation
        const snacks = await query("SELECT * FROM snacks");
        const snackPriceMap = {};
        snacks.forEach(s => {
            snackPriceMap[s.name.toLowerCase()] = s.price;
        });

        let grossGameRevenue = 0;
        let grossCafeteriaRevenue = 0;

        completedSessions.forEach(s => {
            const sessionPaidAmount = s.paymentMethod === 'unpaid' ? 0 : Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
            let sessionCafeteriaCost = 0;

            if (s.cafeteriaCost !== null && s.cafeteriaCost !== undefined) {
                sessionCafeteriaCost = s.cafeteriaCost;
            } else if (s.stationId === 'cafe' || s.activityId === 'a_snack') {
                sessionCafeteriaCost = s.totalCost || 0;
            } else if (s.itemsSummary) {
                const parts = s.itemsSummary.split(',');
                parts.forEach(part => {
                    const match = part.trim().match(/^(\d+)x\s+(.+)$/);
                    if (match) {
                        const qty = parseInt(match[1], 10);
                        const name = match[2].trim().toLowerCase();
                        const price = snackPriceMap[name] || 0;
                        sessionCafeteriaCost += qty * price;
                    }
                });
            }

            const sessionGameCost = (s.stationId === 'cafe' || s.activityId === 'a_snack') ? 0 : Math.max(0, (s.totalCost || 0) - sessionCafeteriaCost);

            // Apportion the paid amount (prioritize cafeteria cost first)
            let paidCafeteriaCost = Math.min(sessionCafeteriaCost, sessionPaidAmount);
            let paidGameCost = sessionPaidAmount - paidCafeteriaCost;

            grossGameRevenue += paidGameCost;
            grossCafeteriaRevenue += paidCafeteriaCost;
        });

        // Calculate net revenue metrics (expenses are NOT deducted from today's revenue)
        const totalRevenue = grossTotalRevenue;
        const cashRevenue = grossCashRevenue;
        const gpayRevenue = grossGpayRevenue;
        const cafeteriaRevenue = grossCafeteriaRevenue;
        const gameRevenue = grossGameRevenue;

        // Calculate most popular
        const activityCounts = {};
        completedSessions.forEach(s => {
            activityCounts[s.activityId] = (activityCounts[s.activityId] || 0) + 1;
        });

        let popularActivityId = null;
        let maxCount = 0;
        for (const [id, count] of Object.entries(activityCounts)) {
            if (count > maxCount) {
                maxCount = count;
                popularActivityId = id;
            }
        }

        let mostPopularName = "None";
        if (popularActivityId) {
            const act = await get("SELECT name FROM activities WHERE id = ?", [popularActivityId]);
            if (act) mostPopularName = act.name;
        }

        // Calculate all-time net revenue (all days)
        const allExpenses = await query("SELECT * FROM cafeteria_expenses ORDER BY timestamp DESC");

        const allTimeGrossRevenue = allCompletedSessions.reduce((sum, s) => {
            if (s.paymentMethod === 'unpaid') return sum;
            return sum + Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
        }, 0);
        const allTimeExpenses = allExpenses.reduce((sum, e) => sum + e.amount, 0);
        const calculatedAllTimeRevenue = allTimeGrossRevenue - allTimeExpenses;

        const adjRow = await get("SELECT SUM(amount) AS totalAdjustment FROM revenue_history");
        const allTimeRevenueAdjustment = adjRow && adjRow.totalAdjustment ? Number(adjRow.totalAdjustment) : 0;
        const allTimeRevenue = calculatedAllTimeRevenue + allTimeRevenueAdjustment;

        // Fetch all revenue history records
        const revenueHistory = await query("SELECT * FROM revenue_history ORDER BY timestamp DESC");

        res.json({
            totalRevenue: Number(totalRevenue.toFixed(2)),
            cashRevenue: Number(cashRevenue.toFixed(2)),
            gpayRevenue: Number(gpayRevenue.toFixed(2)),
            unpaidRevenue: Number(unpaidRevenue.toFixed(2)),
            allTimeUnpaid: Number(allTimeUnpaid.toFixed(2)),
            gameRevenue: Number(gameRevenue.toFixed(2)),
            cafeteriaRevenue: Number(cafeteriaRevenue.toFixed(2)),
            allTimeRevenue: Number(allTimeRevenue.toFixed(2)),
            
            // Detailed gross & expenses breakdowns
            grossTotalRevenue: Number(grossTotalRevenue.toFixed(2)),
            grossCashRevenue: Number(grossCashRevenue.toFixed(2)),
            grossGpayRevenue: Number(grossGpayRevenue.toFixed(2)),
            grossCafeteriaRevenue: Number(grossCafeteriaRevenue.toFixed(2)),
            totalExpenses: Number(totalExpenses.toFixed(2)),
            cashExpenses: Number(cashExpenses.toFixed(2)),
            gpayExpenses: Number(gpayExpenses.toFixed(2)),

            totalSessions,
            mostPopularActivity: mostPopularName,
            sessions: completedSessions,
            expenses: expenses,
            allExpensesList: allExpenses,
            revenueHistory: revenueHistory
        });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all completed sessions (history) for exporting
app.get('/api/sessions/all', async (req, res) => {
    try {
        const allSessions = await query(`
            SELECT s.*, a.name AS activityName, st.name AS stationName
            FROM sessions s
            LEFT JOIN activities a ON s.activityId = a.id
            LEFT JOIN stations st ON s.stationId = st.id
            WHERE s.status = 'completed' 
            ORDER BY s.endTime ASC
        `);
        res.json(allSessions);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all cafeteria expenses for exporting
app.get('/api/cafeteria-expenses/all', async (req, res) => {
    try {
        const allExpenses = await query("SELECT * FROM cafeteria_expenses ORDER BY timestamp ASC");
        res.json(allExpenses);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get cafeteria expenses for a business date
app.get('/api/cafeteria-expenses', async (req, res) => {
    try {
        const queryDate = req.query.date || getLocalISOString().split('T')[0];
        const expenses = await query("SELECT * FROM cafeteria_expenses WHERE businessDate = ? ORDER BY timestamp DESC", [queryDate]);
        res.json(expenses);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add a cafeteria expense
app.post('/api/cafeteria-expenses', async (req, res) => {
    const { description, amount, paymentMethod } = req.body;
    try {
        if (!description || amount === undefined || isNaN(Number(amount)) || !paymentMethod) {
            return res.status(400).json({ error: 'Description, amount, and payment method are required.' });
        }
        const id = generateUUID();
        const timestamp = getLocalISOString();
        
        let bdRow = await get("SELECT value FROM settings WHERE key = 'currentBusinessDate'");
        let businessDate = bdRow ? bdRow.value : timestamp.split('T')[0];

        await run(
            "INSERT INTO cafeteria_expenses (id, description, amount, paymentMethod, businessDate, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
            [id, description, Number(amount), paymentMethod, businessDate, timestamp]
        );
        res.json({ success: true, id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete a cafeteria expense
app.delete('/api/cafeteria-expenses/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await run("DELETE FROM cafeteria_expenses WHERE id = ?", [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Anything that doesn't match an API route should serve the React frontend index.html
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/dist/index.html'));
});

app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
});
