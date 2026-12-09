import { Preferences } from '@capacitor/preferences';
import { createInvoiceSnapshot } from './invoiceUtils.js';
import {
    getGameBreakdown,
    addExtensionToCurrentGame,
    finishCurrentGame
} from './gameBreakdown.js';

const generateUUID = () => {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
};

const getLocalISOString = () => {
    const tzOffset = (new Date()).getTimezoneOffset() * 60000;
    return (new Date(Date.now() - tzOffset)).toISOString().slice(0, -1);
};

const getTable = async (tableName) => {
    const { value } = await Preferences.get({ key: tableName });
    return value ? JSON.parse(value) : [];
};

const saveTable = async (tableName, data) => {
    await Preferences.set({ key: tableName, value: JSON.stringify(data) });
};

const getSetting = async (key) => {
    const { value } = await Preferences.get({ key });
    return value;
};

const saveSetting = async (key, val) => {
    await Preferences.set({ key, value: val });
};

const findOrCreateLocalPlayer = async (nameValue, phoneValue) => {
    const name = (nameValue || '').trim();
    const phone = (phoneValue || '').trim();
    if (!name || /^(guest|walk-in)$/i.test(name)) return null;
    const players = await getTable('players');
    let player = players.find(p => p.name.trim().toLowerCase() === name.toLowerCase() && (p.phone || '').trim() === phone);
    if (player) return player.id;
    const timestamp = getLocalISOString();
    player = {
        id: generateUUID(),
        name,
        photoUrl: '',
        phone,
        email: '',
        team: '',
        joinedAt: timestamp.slice(0, 10),
        notes: '',
        createdAt: timestamp,
        updatedAt: timestamp
    };
    players.push(player);
    await saveTable('players', players);
    return player.id;
};

const getRevenueBaseTotal = async () => {
    const sessions = (await getTable('sessions')).filter(s => s.status === 'completed');
    const allExpenses = await getTable('cafeteria_expenses');
    let allTimeGross = 0;
    sessions.forEach(s => {
        if (s.paymentMethod !== 'unpaid') allTimeGross += Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
    });
    let allTimeExp = allExpenses.reduce((s, e) => s + e.amount, 0);
    return allTimeGross - allTimeExp;
};

// --- INITIALIZE DEFAULT DATA ---
const initDB = async () => {
    const { value: isInit } = await Preferences.get({ key: 'gamezone_db_initialized_v4' });

    const defaultStations = [
            { id: 's1', name: 'PS5 FAT', type: 'console', isOccupied: 0 },
            { id: 's2', name: 'PS5 SLIM', type: 'console', isOccupied: 0 },
            { id: 's3', name: 'Snooker 6x12', type: 'table_6x12', isOccupied: 0 },
            { id: 's4', name: 'Snooker 5x10 MARB', type: 'table_5x10', isOccupied: 0 },
            { id: 's5', name: 'Snooker 5x10 SLATE', type: 'table_5x10', isOccupied: 0 },
            { id: 's6', name: 'Xing Pai 6x12', type: 'table_xingpai_6x12', isOccupied: 0 },
            { id: 's7', name: 'PC 1', type: 'pc', isOccupied: 0 },
            { id: 's8', name: 'Steering Wheel', type: 'steering_wheel', isOccupied: 0 }
        ];
        const defaultActivities = [
            { id: "a1", name: "Pool (25 Min)", price: 60.0, durationMinutes: 25, category: "table_5x10", hourlyRate: 144 },
            { id: "a2", name: "Shot Clock (Century)", price: 100.0, durationMinutes: 30, category: "table_5x10", hourlyRate: 200 },
            { id: "a3", name: "Shot Clock (Century)", price: 100.0, durationMinutes: 30, category: "table_6x12", hourlyRate: 200 },
            { id: "a4", name: "Cricket", price: 200.0, durationMinutes: 45, category: "table_5x10", hourlyRate: 266 },
            { id: "a5", name: "Cricket", price: 200.0, durationMinutes: 45, category: "table_6x12", hourlyRate: 266 },
            { id: "a6", name: "Safal (1 Frame)", price: 100.0, durationMinutes: 30, category: "table_5x10", hourlyRate: 200 },
            { id: "a7", name: "Safal (1 Frame)", price: 100.0, durationMinutes: 30, category: "table_6x12", hourlyRate: 200 },
            { id: "a8", name: "Snooker", price: 70.0, durationMinutes: 25, category: "table_5x10", hourlyRate: 168 },
            { id: "a9", name: "Snooker", price: 100.0, durationMinutes: 30, category: "table_6x12", hourlyRate: 200 },
            { id: "a10", name: "RD", price: 120.0, durationMinutes: 30, category: "table_6x12", hourlyRate: 240 },
            { id: "a11", name: "RD", price: 90.0, durationMinutes: 30, category: "table_5x10", hourlyRate: 180 },
            { id: "a12", name: "Ps5 - 1 Player", price: 60.0, durationMinutes: 30, category: "console", hourlyRate: 120 },
            { id: "a13", name: "Ps5 - 2 Player", price: 100.0, durationMinutes: 30, category: "console", hourlyRate: 200 },
            { id: "a14", name: "Ps5 - 3 Player", price: 130.0, durationMinutes: 30, category: "console", hourlyRate: 260 },
            { id: "a15", name: "Ps5 - 4 Player", price: 150.0, durationMinutes: 30, category: "console", hourlyRate: 300 },
            { id: "a16", name: "Ps5 - 1 Player", price: 100.0, durationMinutes: 60, category: "console", hourlyRate: 100 },
            { id: "a17", name: "Ps5 - 2 Player", price: 150.0, durationMinutes: 60, category: "console", hourlyRate: 150 },
            { id: "a18", name: "Ps5 - 3 Player", price: 200.0, durationMinutes: 60, category: "console", hourlyRate: 200 },
            { id: "a19", name: "Ps5 - 4 Player", price: 250.0, durationMinutes: 60, category: "console", hourlyRate: 250 },
            { id: "a20", name: "Pool (1 Frame)", price: 30.0, durationMinutes: 10, category: "table_5x10", hourlyRate: 180 },
            { id: "a21", name: "Shot Clock (Half Century)", price: 70.0, durationMinutes: 15, category: "table_5x10", hourlyRate: 280 },
            { id: "a22", name: "Shot Clock (Half Century)", price: 70.0, durationMinutes: 15, category: "table_6x12", hourlyRate: 280 },
            { id: "a23", name: "Snooker", price: 120.0, durationMinutes: 30, category: "table_xingpai_6x12", hourlyRate: 240 },
            { id: "a24", name: "RD", price: 140.0, durationMinutes: 30, category: "table_xingpai_6x12", hourlyRate: 280 },
            { id: "a25", name: "Safal (1 Frame)", price: 120.0, durationMinutes: 30, category: "table_xingpai_6x12", hourlyRate: 240 },
            { id: "a26", name: "Cricket", price: 220.0, durationMinutes: 45, category: "table_xingpai_6x12", hourlyRate: 293 },
            { id: "a27", name: "Shot Clock (Half Century)", price: 90.0, durationMinutes: 15, category: "table_xingpai_6x12", hourlyRate: 360 },
            { id: "a28", name: "Shot Clock (Century)", price: 120.0, durationMinutes: 30, category: "table_xingpai_6x12", hourlyRate: 240 },
            { id: "a29", name: "PC Gaming (30 Min)", price: 90.0, durationMinutes: 30, category: "pc", hourlyRate: 180 },
            { id: "a30", name: "PC Gaming (60 Min)", price: 150.0, durationMinutes: 60, category: "pc", hourlyRate: 150 },
            { id: "a31", name: "PC Gaming Online (60 Min)", price: 150.0, durationMinutes: 60, category: "pc", hourlyRate: 150 },
            { id: "a32", name: "PC Gaming (120 Min)", price: 250.0, durationMinutes: 120, category: "pc", hourlyRate: 125 },
            { id: "a33", name: "PC Gaming (180 Min)", price: 350.0, durationMinutes: 180, category: "pc", hourlyRate: 116.67 },
            { id: "a34", name: "Steering Wheel - PS5 (30 Min)", price: 120.0, durationMinutes: 30, category: "steering_wheel", hourlyRate: 240 },
            { id: "a35", name: "Steering Wheel - PS5 (60 Min)", price: 200.0, durationMinutes: 60, category: "steering_wheel", hourlyRate: 200 },
            { id: "a36", name: "Steering Wheel - PC (30 Min)", price: 150.0, durationMinutes: 30, category: "steering_wheel", hourlyRate: 300 },
            { id: "a37", name: "Steering Wheel - PC (60 Min)", price: 220.0, durationMinutes: 60, category: "steering_wheel", hourlyRate: 220 }
        ];
        const defaultSnacks = [
            { id: "sn1", name: "Tea", price: 20.0, category: "drinks" },
            { id: "sn2", name: "Masala Tea", price: 25.0, category: "drinks" },
            { id: "sn3", name: "Coffee", price: 30.0, category: "drinks" },
            { id: "sn4", name: "Born (Bournvita)", price: 30.0, category: "drinks" },
            { id: "sn5", name: "Samosa", price: 15.0, category: "snacks" },
            { id: "sn6", name: "Chinese Samosa", price: 20.0, category: "snacks" },
            { id: "sn7", name: "Chinese Roll", price: 15.0, category: "snacks" },
            { id: "sn8", name: "Bread Pakoda", price: 15.0, category: "snacks" },
            { id: "sn9", name: "Maggie", price: 50.0, category: "maggie" },
            { id: "sn10", name: "Cheese Maggie", price: 100.0, category: "maggie" },
            { id: "sn11", name: "Vegetable Maggie", price: 80.0, category: "maggie" },
            { id: "sn12", name: "Cheese Vegetable Maggie", price: 80.0, category: "maggie" },
            { id: "sn13", name: "Cold Drink (S)", price: 20.0, category: "drinks" },
            { id: "sn14", name: "Cold Drink (M)", price: 30.0, category: "drinks" },
            { id: "sn16", name: "Butter Milk", price: 20.0, category: "drinks" },
            { id: "sn17", name: "Water (S)", price: 10.0, category: "drinks" },
            { id: "sn18", name: "Water (M)", price: 20.0, category: "drinks" },
            { id: "sn19", name: "Veg. Grilled Sandwich", price: 70.0, category: "sandwiches" },
            { id: "sn20", name: "Veg. Cheese Grilled Sandwich", price: 90.0, category: "sandwiches" },
            { id: "sn21", name: "Bread Butter", price: 30.0, category: "sandwiches" },
            { id: "sn22", name: "Bread Butter Toast", price: 50.0, category: "sandwiches" },
            { id: "sn23", name: "Cigarette", price: 15.0, category: "other" },
            { id: "sn24", name: "Cigarette", price: 30.0, category: "other" },
            { id: "sn25", name: "Puff", price: 15.0, category: "snacks" },
            { id: "sn26", name: "Chinese Puff", price: 20.0, category: "snacks" },
            { id: "sn27", name: "Cheese Puff", price: 40.0, category: "snacks" },
            { id: "sn28", name: "Chinese Cheese Puff", price: 50.0, category: "snacks" },
            { id: "sn29", name: "Bread Butter Cheese", price: 40.0, category: "sandwiches" },
            { id: "sn30", name: "Bread Butter Toast Cheese", price: 60.0, category: "sandwiches" },
            { id: "sn31", name: "Basket Puri (6 Pieces)", price: 60.0, category: "snacks" },
            { id: "sn32", name: "Garlic Bread (2 Pieces)", price: 50.0, category: "pizza" },
            { id: "sn33", name: "Garlic Bread (4 Pieces)", price: 90.0, category: "pizza" },
            { id: "sn34", name: "Margherita Pizza", price: 90.0, category: "pizza" },
            { id: "sn35", name: "Veg. Pizza", price: 110.0, category: "pizza" },
            { id: "sn36", name: "Veg. Maggie Pizza", price: 130.0, category: "pizza" },
            { id: "sn37", name: "Veg. Maggie Cheese Pizza", price: 150.0, category: "pizza" },
            { id: "sn38", name: "Mini Margarita Pizza", price: 49.0, category: "pizza" },
            { id: "sn39", name: "Pizza Sandwich", price: 69.0, category: "sandwiches" },
            { id: "sn40", name: "Maggie Sandwich (2 Pieces)", price: 99.0, category: "sandwiches" },
            { id: "sn41", name: "Extra Cheese", price: 20.0, category: "other" },
            { id: "sn42", name: "Combo: Veg Grill + Bread + 2 Drinks", price: 119.0, category: "combos" },
            { id: "sn43", name: "Combo: 2 Tea + 2 Samosa", price: 69.0, category: "combos" },
            { id: "sn44", name: "Combo: Margarita + Garlic Bread + 2 Drinks", price: 169.0, category: "combos" },
            { id: "sn45", name: "Combo: Cheese Maggie Pizza + Margarita + 2 Drinks", price: 249.0, category: "combos" },
            { id: "sn46", name: "Combo: Cheese + Veg Maggie + 2 Drinks", price: 119.0, category: "combos" },
            { id: "sn47", name: "Soft Drink Tin (S)", price: 50.0, category: "drinks" },
            { id: "sn48", name: "Soft Drink Tin (L)", price: 60.0, category: "drinks" },
            { id: "sn49", name: "Red Bull", price: 130.0, category: "drinks" }
        ];

    if (!isInit) {
        // Only set default tables if they don't already exist
        const existingStations = await getTable('stations');
        if (existingStations.length === 0) await saveTable('stations', defaultStations);

        const existingActivities = await getTable('activities');
        if (existingActivities.length === 0) await saveTable('activities', defaultActivities);

        const existingSnacks = await getTable('snacks');
        if (existingSnacks.length === 0) await saveTable('snacks', defaultSnacks);

        const existingSessions = await getTable('sessions');
        if (existingSessions.length === 0) await saveTable('sessions', []);

        const existingExpenses = await getTable('cafeteria_expenses');
        if (existingExpenses.length === 0) await saveTable('cafeteria_expenses', []);

        const existingHistory = await getTable('revenue_history');
        if (existingHistory.length === 0) await saveTable('revenue_history', []);

        const existingDate = await getSetting('currentBusinessDate');
        if (!existingDate) await saveSetting('currentBusinessDate', getLocalISOString().split('T')[0]);

        await Preferences.set({ key: 'gamezone_db_initialized_v4', value: 'true' });
    }

    // Non-destructively bring an already-set-up device's stations/activities/snacks up to date
    // with newly added or corrected defaults (e.g. new stations, renamed items, new menu items)
    // without touching the user's own custom stations, sessions, or history.
    // Bump DEFAULTS_SYNC_VERSION whenever defaultStations/defaultActivities/defaultSnacks change.
    const DEFAULTS_SYNC_VERSION = 'v8';
    const { value: syncedVersion } = await Preferences.get({ key: 'gamezone_defaults_synced' });
    if (syncedVersion !== DEFAULTS_SYNC_VERSION) {
        const mergeDefaults = async (tableName, defaultItems, preserveKeys = []) => {
            const existing = await getTable(tableName);
            const existingIds = new Set(existing.map(item => item.id));
            const merged = existing.map(item => {
                const def = defaultItems.find(d => d.id === item.id);
                if (!def) return item;
                const preserved = {};
                preserveKeys.forEach(k => { preserved[k] = item[k]; });
                return { ...def, ...preserved };
            });
            defaultItems.forEach(def => {
                if (!existingIds.has(def.id)) merged.push({ ...def });
            });
            await saveTable(tableName, merged);
        };

        await mergeDefaults('stations', defaultStations, ['isOccupied']);
        await mergeDefaults('activities', defaultActivities);
        await mergeDefaults('snacks', defaultSnacks);

        await Preferences.set({ key: 'gamezone_defaults_synced', value: DEFAULTS_SYNC_VERSION });
    }

    const { value: playerMigrationVersion } = await Preferences.get({ key: 'gamezone_player_migration_v2' });
    if (playerMigrationVersion !== 'done') {
        const players = await getTable('players');
        const sessions = await getTable('sessions');
        for (const session of sessions) {
            if (session.playerId || session.stationId === 'cafe' || session.activityId === 'a_snack') continue;
            const enteredName = (session.playerName || '').trim();
            const isGuest = !enteredName || /^(guest|walk-in)$/i.test(enteredName);
            const name = isGuest ? 'Guest Player' : enteredName;
            const phone = isGuest ? '' : (session.playerPhone || '').trim();
            let player = players.find(p => p.name.trim().toLowerCase() === name.toLowerCase() && (p.phone || '').trim() === phone);
            if (!player) {
                const timestamp = getLocalISOString();
                player = {
                    id: generateUUID(),
                    name,
                    photoUrl: '',
                    phone,
                    email: '',
                    team: '',
                    joinedAt: (session.startTime || '').slice(0, 10),
                    notes: '',
                    createdAt: timestamp,
                    updatedAt: timestamp
                };
                players.push(player);
            }
            session.playerId = player.id;
            session.playerName = name;
            session.playerPhone = phone;
        }
        await saveTable('players', players);
        await saveTable('sessions', sessions);
        await Preferences.set({ key: 'gamezone_player_migration_v2', value: 'done' });
    }
};

const originalFetch = window.fetch;

// Intercept window.fetch
window.fetch = async (...args) => {
    await initDB();
    let [resource, config] = args;
    if (typeof resource === 'string' && resource.includes('/api/')) {
        const method = config?.method || 'GET';
        const body = config?.body ? JSON.parse(config.body) : null;
        const endpoint = resource.split('/api/')[1].split('?')[0];
        const queryParams = new URLSearchParams(resource.split('?')[1]);

        console.log(`[LocalDB] Intercepted ${method} /api/${endpoint}`, body);

        const okResponse = (data) => Promise.resolve(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        const errorResponse = (msg, status = 400) => Promise.resolve(new Response(JSON.stringify({ error: msg }), { status, headers: { 'Content-Type': 'application/json' } }));

        try {
            // GET /api/stations
            if (endpoint === 'stations' && method === 'GET') {
                const stations = await getTable('stations');
                const sessions = await getTable('sessions');
                const activities = await getTable('activities');
                
                const activeSessions = sessions
                    .filter(s => ['active', 'paused'].includes(s.status))
                    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
                
                const sessionsByStation = {};
                activeSessions.forEach(s => {
                    sessionsByStation[s.stationId] = s;
                });
                
                const result = stations.map(st => {
                    const session = sessionsByStation[st.id];
                    if (session) {
                        const activity = activities.find(a => a.id === session.activityId);
                        session.activityName = activity ? activity.name : null;
                    }
                    return { ...st, activeSession: session || null };
                });
                return okResponse(result);
            }

            // POST /api/stations
            if (endpoint === 'stations' && method === 'POST') {
                const stations = await getTable('stations');
                const newStation = { id: generateUUID(), name: body.name, type: body.type, isOccupied: 0 };
                stations.push(newStation);
                await saveTable('stations', stations);
                return okResponse({ success: true, id: newStation.id });
            }

            // DELETE /api/stations/:id
            if (endpoint.startsWith('stations/') && method === 'DELETE') {
                const id = endpoint.split('/')[1];
                let stations = await getTable('stations');
                const station = stations.find(s => s.id === id);
                if (station && station.isOccupied) return errorResponse("Cannot remove an occupied station");
                stations = stations.filter(s => s.id !== id);
                await saveTable('stations', stations);
                return okResponse({ success: true });
            }

            // GET /api/activities
            if (endpoint === 'activities' && method === 'GET') return okResponse(await getTable('activities'));

            // Player profiles
            if (endpoint === 'players' && method === 'GET') {
                const players = await getTable('players');
                return okResponse(players.sort((a, b) => a.name.localeCompare(b.name)));
            }
            if (endpoint.startsWith('players/') && method === 'GET') {
                const parts = endpoint.split('/');
                if (parts.length === 3 && parts[2] === 'invoices') {
                    const invoices = (await getTable('invoices'))
                        .filter(invoice => invoice.playerId === parts[1])
                        .sort((a, b) => new Date(b.invoiceDate) - new Date(a.invoiceDate));
                    return okResponse(invoices);
                }
            }
            if (endpoint.startsWith('invoices/') && method === 'GET') {
                const id = endpoint.split('/')[1];
                const invoice = (await getTable('invoices')).find(row => row.id === id);
                return invoice ? okResponse(invoice) : errorResponse('Invoice not found.', 404);
            }
            if (endpoint.match(/^sessions\/[^/]+\/invoice$/) && method === 'GET') {
                const sessionId = endpoint.split('/')[1];
                const invoice = (await getTable('invoices')).find(row => row.sessionId === sessionId);
                return invoice ? okResponse(invoice) : errorResponse('Invoice not found for this session.', 404);
            }
            if (endpoint === 'players' && method === 'POST') {
                if (!body.name || !body.name.trim()) return errorResponse('Player name is required.');
                const timestamp = getLocalISOString();
                const player = {
                    id: generateUUID(),
                    name: body.name.trim(),
                    photoUrl: body.photoUrl || '',
                    phone: body.phone || '',
                    email: body.email || '',
                    team: body.team || '',
                    joinedAt: body.joinedAt || '',
                    notes: body.notes || '',
                    createdAt: timestamp,
                    updatedAt: timestamp
                };
                const players = await getTable('players');
                if (players.some(p => p.name.trim().toLowerCase() === player.name.toLowerCase() && (p.phone || '').trim() === player.phone.trim())) {
                    return errorResponse('A player with this name and phone already exists.', 409);
                }
                players.push(player);
                await saveTable('players', players);
                return okResponse({ success: true, id: player.id });
            }
            if (endpoint.startsWith('players/') && method === 'PUT') {
                const id = endpoint.split('/')[1];
                if (!body.name || !body.name.trim()) return errorResponse('Player name is required.');
                const players = await getTable('players');
                const player = players.find(p => p.id === id);
                if (!player) return errorResponse('Player not found.', 404);
                if (players.some(p => p.id !== id && p.name.trim().toLowerCase() === body.name.trim().toLowerCase() && (p.phone || '').trim() === (body.phone || '').trim())) {
                    return errorResponse('Another player already has this name and phone.', 409);
                }
                Object.assign(player, {
                    name: body.name.trim(),
                    photoUrl: body.photoUrl || '',
                    phone: body.phone || '',
                    email: body.email || '',
                    team: body.team || '',
                    joinedAt: body.joinedAt || '',
                    notes: body.notes || '',
                    updatedAt: getLocalISOString()
                });
                const sessions = await getTable('sessions');
                sessions.forEach(session => {
                    if (session.playerId === id) {
                        session.playerName = player.name;
                        session.playerPhone = player.phone;
                    }
                });
                await saveTable('players', players);
                await saveTable('sessions', sessions);
                return okResponse({ success: true });
            }

            // GET /api/snacks
            if (endpoint === 'snacks' && method === 'GET') return okResponse(await getTable('snacks'));
            if (endpoint === 'snacks' && method === 'POST') {
                if (!body.name || !body.name.trim() || !Number.isFinite(Number(body.price)) || Number(body.price) < 0 || !body.category) {
                    return errorResponse('Snack name, a valid non-negative price, and category are required.');
                }
                const snacks = await getTable('snacks');
                const snack = {
                    id: generateUUID(),
                    name: body.name.trim(),
                    price: Number(body.price),
                    category: body.category
                };
                snacks.push(snack);
                await saveTable('snacks', snacks);
                return okResponse({ success: true, id: snack.id });
            }
            if (endpoint.startsWith('snacks/') && method === 'PUT') {
                if (!body.name || !body.name.trim() || !Number.isFinite(Number(body.price)) || Number(body.price) < 0 || !body.category) {
                    return errorResponse('Snack name, a valid non-negative price, and category are required.');
                }
                const id = endpoint.split('/')[1];
                const snacks = await getTable('snacks');
                const snack = snacks.find(item => item.id === id);
                if (!snack) return errorResponse('Snack not found.', 404);
                snack.name = body.name.trim();
                snack.price = Number(body.price);
                snack.category = body.category;
                await saveTable('snacks', snacks);
                return okResponse({ success: true });
            }
            if (endpoint.startsWith('snacks/') && method === 'DELETE') {
                const id = endpoint.split('/')[1];
                const snacks = await getTable('snacks');
                if (!snacks.some(item => item.id === id)) return errorResponse('Snack not found.', 404);
                await saveTable('snacks', snacks.filter(item => item.id !== id));
                return okResponse({ success: true });
            }

            // GET /api/settings/business-date
            if (endpoint === 'settings/business-date' && method === 'GET') {
                let bd = await getSetting('currentBusinessDate');
                if (!bd) {
                    bd = getLocalISOString().split('T')[0];
                    await saveSetting('currentBusinessDate', bd);
                }
                return okResponse({ businessDate: bd });
            }

            // POST /api/settings/close-day
            if (endpoint === 'settings/close-day' && method === 'POST') {
                const newDate = getLocalISOString().split('T')[0];
                await saveSetting('currentBusinessDate', newDate);
                return okResponse({ success: true, businessDate: newDate });
            }

            // POST /api/sessions/start
            if (endpoint === 'sessions/start' && method === 'POST') {
                const { stationId, activityId, playerName, playerPhone } = body;
                const stations = await getTable('stations');
                const activities = await getTable('activities');
                const sessions = await getTable('sessions');

                const station = stations.find(s => s.id === stationId);
                if (!station) return errorResponse("Station not found");
                if (station.isOccupied) return errorResponse("Station already occupied");

                const activity = activities.find(a => a.id === activityId);
                if (!activity) return errorResponse("Activity not found");

                const businessDate = (await getSetting('currentBusinessDate')) || getLocalISOString().split('T')[0];
                const startTime = getLocalISOString();
                const normalizedPlayerName = String(playerName || '').trim() || 'Guest Player';
                const normalizedPlayerPhone = String(playerPhone || '').trim();
                const playerId = await findOrCreateLocalPlayer(normalizedPlayerName, normalizedPlayerPhone);
                const newSession = {
                    id: generateUUID(),
                    stationId,
                    activityId,
                    playerId,
                    playerName: normalizedPlayerName,
                    playerPhone: normalizedPlayerPhone,
                    plannedDuration: activity.durationMinutes,
                    startTime,
                    totalCost: activity.price,
                    status: 'active',
                    businessDate,
                    gameBreakdown: JSON.stringify([{
                        activityId,
                        name: activity.name,
                        amount: Number(activity.price),
                        durationMinutes: 0
                    }])
                };

                sessions.forEach(s => {
                    if (s.stationId === stationId && ['active', 'paused'].includes(s.status)) {
                        s.status = 'completed';
                        s.endTime = startTime;
                    }
                });

                sessions.push(newSession);
                await saveTable('sessions', sessions);
                const stIndex = stations.findIndex(s => s.id === stationId);
                stations[stIndex].isOccupied = 1;
                await saveTable('stations', stations);

                return okResponse({ success: true, sessionId: newSession.id, startTime });
            }

            // POST /api/sessions/extend
            if (endpoint === 'sessions/extend' && method === 'POST') {
                const { stationId, addedMinutes, addedCost } = body;
                const sessions = await getTable('sessions');
                const activities = await getTable('activities');
                const sessionIndex = sessions.findIndex(s => s.stationId === stationId && ['active', 'paused'].includes(s.status));
                if (sessionIndex === -1) return errorResponse("No active session");

                const session = sessions[sessionIndex];
                const activity = activities.find(item => item.id === session.activityId);
                session.plannedDuration = (session.plannedDuration || 0) + Number(addedMinutes);
                session.totalCost = (session.totalCost || 0) + Number(addedCost);
                session.gameBreakdown = JSON.stringify(addExtensionToCurrentGame(
                    getGameBreakdown(session, activity ? activity.name : session.activityId),
                    Number(addedCost)
                ));
                if (session.paymentMethod === 'unpaid') session.unpaidAmount = session.totalCost;
                await saveTable('sessions', sessions);

                return okResponse({ success: true });
            }

            // POST /api/sessions/add-game (play a different game on the same station without ending
            // the occupation; time played past the current game's planned duration is deducted
            // from the new game's time)
            if (endpoint === 'sessions/add-game' && method === 'POST') {
                const { stationId, newActivityId } = body;
                const sessions = await getTable('sessions');
                const activities = await getTable('activities');
                const sessionIndex = sessions.findIndex(s => s.stationId === stationId && ['active', 'paused'].includes(s.status));
                if (sessionIndex === -1) return errorResponse("No active session for this station");

                const session = sessions[sessionIndex];
                const newActivity = activities.find(a => a.id === newActivityId);
                if (!newActivity) return errorResponse("Activity not found");
                const oldActivity = activities.find(a => a.id === session.activityId);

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
                const logEntry = `${oldActivity ? oldActivity.name : session.activityId} (${Math.round(elapsedMinutes)}m)`;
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

                sessions[sessionIndex].activityId = newActivityId;
                sessions[sessionIndex].startTime = nowStr;
                sessions[sessionIndex].endTime = null;
                sessions[sessionIndex].plannedDuration = newPlannedDuration;
                sessions[sessionIndex].totalCost = (session.totalCost || 0) + newActivity.price;
                if (sessions[sessionIndex].paymentMethod === 'unpaid') sessions[sessionIndex].unpaidAmount = sessions[sessionIndex].totalCost;
                sessions[sessionIndex].status = 'active';
                sessions[sessionIndex].activityLog = session.activityLog ? `${session.activityLog}, ${logEntry}` : logEntry;
                sessions[sessionIndex].gameBreakdown = JSON.stringify(gameBreakdown);

                await saveTable('sessions', sessions);
                return okResponse({ success: true, newPlannedDuration, overageMinutes: Number(overageMinutes.toFixed(2)) });
            }

            // POST /api/sessions/cancel
            if (endpoint === 'sessions/cancel' && method === 'POST') {
                const { stationId } = body;
                const sessions = await getTable('sessions');
                const stations = await getTable('stations');

                const sessionIndex = sessions.findIndex(s => s.stationId === stationId && ['active', 'paused'].includes(s.status));
                if (sessionIndex !== -1) {
                    sessions[sessionIndex].status = 'cancelled';
                    await saveTable('sessions', sessions);
                }

                const stIndex = stations.findIndex(s => s.id === stationId);
                if (stIndex !== -1) {
                    stations[stIndex].isOccupied = 0;
                    await saveTable('stations', stations);
                }

                return okResponse({ success: true });
            }

            // POST /api/sessions/stop
            if (endpoint === 'sessions/stop' && method === 'POST') {
                const { stationId, sessionId, paymentMethod = 'cash', unpaidAmount = 0 } = body;
                if (!stationId || !['cash', 'gpay', 'unpaid'].includes(paymentMethod)) {
                    return errorResponse('A station and valid payment method are required.');
                }
                const outstanding = Number(unpaidAmount);
                if (!Number.isFinite(outstanding) || outstanding < 0) {
                    return errorResponse('Outstanding amount must be a valid non-negative amount.');
                }
                const sessions = await getTable('sessions');
                const stations = await getTable('stations');
                const invoices = await getTable('invoices');

                const existingInvoice = sessionId && invoices.find(invoice => invoice.sessionId === sessionId);
                if (existingInvoice) {
                    const existingSession = sessions.find(session => session.id === sessionId);
                    if (existingSession) {
                        existingSession.status = 'completed';
                        existingSession.endTime = existingInvoice.session.endTime;
                        existingSession.durationMinutes = existingInvoice.session.durationMinutes;
                        existingSession.paymentMethod = existingInvoice.paymentMethod;
                        existingSession.unpaidAmount = existingInvoice.balanceDue;
                    }
                    const occupiedStation = stations.find(station => station.id === existingInvoice.session.stationId);
                    if (occupiedStation) occupiedStation.isOccupied = 0;
                    await saveTable('sessions', sessions);
                    await saveTable('stations', stations);
                    return okResponse({ success: true, alreadyCompleted: true, invoice: existingInvoice });
                }

                const sessionIndex = sessions.findIndex(s =>
                    (sessionId ? s.id === sessionId : s.stationId === stationId)
                    && s.stationId === stationId
                    && ['active', 'paused'].includes(s.status)
                );
                if (sessionIndex === -1) return errorResponse('No matching active session is available to check out.', 409);

                const session = sessions[sessionIndex];
                const issuedAt = getLocalISOString();
                const endTimeStr = session.status === 'paused' ? session.endTime : issuedAt;
                const start = new Date(session.startTime);
                const end = new Date(endTimeStr);
                const total = Number(session.totalCost);
                if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
                    return errorResponse('The session has missing or invalid start/end times and cannot be invoiced.');
                }
                if (session.totalCost === null || session.totalCost === undefined || !Number.isFinite(total) || total < 0) {
                    return errorResponse('The recorded session total is missing or invalid and cannot be invoiced.');
                }
                const cafeteriaTotal = session.cafeteriaCost === null || session.cafeteriaCost === undefined
                    ? null
                    : Number(session.cafeteriaCost);
                if (cafeteriaTotal !== null && (!Number.isFinite(cafeteriaTotal) || cafeteriaTotal < 0 || cafeteriaTotal > total)) {
                    return errorResponse('The recorded cafeteria total is inconsistent with the session total.');
                }

                const sessionPaymentMethod = paymentMethod;
                const sessionOutstanding = sessionPaymentMethod === 'unpaid' ? total : outstanding;
                if (sessionOutstanding > total) {
                    return errorResponse('Outstanding amount cannot exceed the recorded session total.');
                }
                const activities = await getTable('activities');
                const activity = activities.find(item => item.id === session.activityId);
                const player = session.playerId
                    ? (await getTable('players')).find(item => item.id === session.playerId)
                    : null;
                const station = stations.find(item => item.id === stationId);
                const durationInMinutes = Number(((end.getTime() - start.getTime()) / 60000).toFixed(2));
                const gameBreakdown = finishCurrentGame(
                    getGameBreakdown(
                        session,
                        activity?.name || session.activityName || session.activityId
                    ),
                    durationInMinutes
                );
                const invoiceId = generateUUID();
                const invoice = createInvoiceSnapshot({
                    session: {
                        ...session,
                        activityName: activity?.name || session.activityName,
                        gameBreakdown,
                        paymentMethod: sessionPaymentMethod,
                        unpaidAmount: sessionOutstanding
                    },
                    player,
                    stationName: station?.name || stationId,
                    endTime: endTimeStr,
                    invoiceNumber: `GZ-${issuedAt.slice(0, 10).replace(/-/g, '')}-${invoiceId.slice(0, 8).toUpperCase()}`,
                    issuedAt
                });
                invoice.session.games = gameBreakdown;
                const invoiceRecord = {
                    id: invoiceId,
                    sessionId: session.id,
                    playerId: session.playerId || null,
                    ...invoice
                };
                invoices.push(invoiceRecord);
                await saveTable('invoices', invoices);

                Object.assign(sessions[sessionIndex], {
                    endTime: endTimeStr,
                    durationMinutes: durationInMinutes,
                    status: 'completed',
                    paymentMethod: sessionPaymentMethod,
                    unpaidAmount: sessionOutstanding,
                    gameBreakdown: JSON.stringify(gameBreakdown)
                });
                await saveTable('sessions', sessions);
                if (station) {
                    station.isOccupied = 0;
                    await saveTable('stations', stations);
                }

                return okResponse({ success: true, totalCost: invoice.total, durationInMinutes, invoice });
            }

            // POST /api/orders/standalone
            if (endpoint === 'orders/standalone' && method === 'POST') {
                const { playerName, playerPhone, totalCost, itemsSummary, paymentMethod, unpaidAmount } = body;
                const sessions = await getTable('sessions');
                const businessDate = (await getSetting('currentBusinessDate')) || getLocalISOString().split('T')[0];
                const startTime = getLocalISOString();
                const playerId = await findOrCreateLocalPlayer(playerName, playerPhone);

                const newSession = {
                    id: generateUUID(),
                    stationId: 'cafe',
                    activityId: 'a_snack',
                    playerId,
                    playerName: playerName || 'Walk-in',
                    playerPhone: playerPhone || '',
                    plannedDuration: 0,
                    startTime,
                    endTime: startTime,
                    durationMinutes: 0,
                    totalCost,
                    cafeteriaCost: totalCost,
                    status: 'completed',
                    itemsSummary,
                    businessDate,
                    paymentMethod: paymentMethod || 'cash',
                    unpaidAmount: unpaidAmount || 0
                };
                sessions.push(newSession);
                await saveTable('sessions', sessions);
                return okResponse({ success: true });
            }

            // DELETE /api/sessions/:id
            if (endpoint.startsWith('sessions/') && endpoint.split('/').length === 2 && method === 'DELETE') {
                const id = endpoint.split('/')[1];
                let sessions = await getTable('sessions');
                const deletedSession = sessions.find(s => s.id === id);
                sessions = sessions.filter(s => s.id !== id);
                if (deletedSession && ['active', 'paused'].includes(deletedSession.status)) {
                    const stations = await getTable('stations');
                    const station = stations.find(st => st.id === deletedSession.stationId);
                    if (station) {
                        station.isOccupied = 0;
                        await saveTable('stations', stations);
                    }
                }
                await saveTable('sessions', sessions);
                return okResponse({ success: true });
            }

            // GET /api/sessions/all
            if (endpoint === 'sessions/all' && method === 'GET') {
                const sessions = (await getTable('sessions')).filter(s => s.status === 'completed');
                const activities = await getTable('activities');
                const stations = await getTable('stations');
                const result = sessions.map(s => {
                    const act = activities.find(a => a.id === s.activityId);
                    const station = stations.find(item => item.id === s.stationId);
                    return {
                        ...s,
                        activityName: act ? act.name : null,
                        stationName: station ? station.name : s.stationId
                    };
                }).sort((a,b) => new Date(a.endTime) - new Date(b.endTime));
                return okResponse(result);
            }

            // POST /api/sessions/update-cost (legacy, by stationId)
            if (endpoint === 'sessions/update-cost' && method === 'POST') {
                const { stationId, newCost } = body;
                const sessions = await getTable('sessions');
                const sIndex = sessions.findIndex(s => s.stationId === stationId && ['active', 'paused'].includes(s.status));
                if (sIndex === -1) return errorResponse("No active session for this station");
                sessions[sIndex].totalCost = Number(newCost);
                if (sessions[sIndex].paymentMethod === 'unpaid') sessions[sIndex].unpaidAmount = Number(newCost);
                await saveTable('sessions', sessions);
                return okResponse({ success: true, newCost: Number(newCost) });
            }

            // Update session cost, items, payment etc
            if (endpoint.match(/^sessions\/[a-zA-Z0-9-]+\/(update-(?!charges)[a-z]+|add-snack)$/) && method === 'POST') {
                const parts = endpoint.split('/');
                const id = parts[1];
                const action = parts[2];
                const sessions = await getTable('sessions');
                const sIndex = sessions.findIndex(s => s.id === id);
                if (sIndex === -1) return errorResponse("Session not found");

                if (action === 'update-cost') {
                    if (sessions[sIndex].paymentMethod === 'unpaid') {
                        sessions[sIndex].unpaidAmount = Number(body.newCost);
                    }
                    sessions[sIndex].totalCost = Number(body.newCost);
                } else if (action === 'update-items') {
                    sessions[sIndex].itemsSummary = body.newItems;
                    if (body.newTotalCost !== undefined) {
                        sessions[sIndex].totalCost = body.newTotalCost;
                        if (sessions[sIndex].paymentMethod === 'unpaid') sessions[sIndex].unpaidAmount = body.newTotalCost;
                        if (body.newCafeCost !== undefined) { sessions[sIndex].cafeteriaCost = body.newCafeCost; }
                    }
                } else if (action === 'update-name') {
                    sessions[sIndex].playerId = await findOrCreateLocalPlayer(body.newName, body.newPhone !== undefined ? body.newPhone : sessions[sIndex].playerPhone);
                    sessions[sIndex].playerName = body.newName;
                    if (body.newPhone !== undefined) sessions[sIndex].playerPhone = body.newPhone;
                } else if (action === 'update-payment') {
                    if (!['cash', 'gpay', 'unpaid'].includes(body.newPaymentMethod)) {
                        return errorResponse('Choose cash, GPay, or unpaid as the payment method.');
                    }
                    sessions[sIndex].paymentMethod = body.newPaymentMethod;
                    sessions[sIndex].unpaidAmount = body.newPaymentMethod === 'unpaid' ? (sessions[sIndex].totalCost || 0) : 0;
                } else if (action === 'add-snack') {
                    sessions[sIndex].totalCost = (sessions[sIndex].totalCost || 0) + Number(body.addedCost);
                    if (sessions[sIndex].paymentMethod === 'unpaid') sessions[sIndex].unpaidAmount = sessions[sIndex].totalCost;
                    sessions[sIndex].cafeteriaCost = (sessions[sIndex].cafeteriaCost || 0) + Number(body.addedCost);
                    sessions[sIndex].itemsSummary = sessions[sIndex].itemsSummary ? `${sessions[sIndex].itemsSummary}, ${body.addedItems}` : body.addedItems;
                }

                await saveTable('sessions', sessions);
                if (action === 'update-payment') {
                    const invoices = await getTable('invoices');
                    const invoice = invoices.find(row => row.sessionId === id);
                    if (invoice) {
                        invoice.paymentMethod = body.newPaymentMethod;
                        invoice.balanceDue = sessions[sIndex].unpaidAmount;
                        invoice.paidAmount = Math.max(0, Number(invoice.total || 0) - invoice.balanceDue);
                        invoice.paymentStatus = invoice.balanceDue === 0
                            ? 'paid'
                            : invoice.paidAmount > 0 ? 'partially paid' : 'unpaid';
                        await saveTable('invoices', invoices);
                    }
                }
                return okResponse({ success: true });
            }

            if (endpoint.match(/^sessions\/[a-zA-Z0-9-]+\/update-charges$/) && method === 'POST') {
                const id = endpoint.split('/')[1];
                const sessions = await getTable('sessions');
                const session = sessions.find(item => item.id === id);
                if (!session) return errorResponse('Session not found.', 404);
                if (session.status !== 'completed') return errorResponse('Only completed sessions can have their charges edited.', 409);

                const gameFee = Number(body.gameFee);
                const cafeBill = Number(body.cafeBill);
                const oldTotal = Number(session.totalCost);
                if (body.gameFee === null || body.gameFee === undefined || String(body.gameFee).trim() === ''
                    || body.cafeBill === null || body.cafeBill === undefined || String(body.cafeBill).trim() === ''
                    || !Number.isFinite(gameFee) || gameFee < 0 || !Number.isFinite(cafeBill) || cafeBill < 0) {
                    return errorResponse('Game fee and cafe bill must be valid non-negative amounts.');
                }
                if (!Number.isFinite(oldTotal) || oldTotal < 0) return errorResponse('The recorded session total is invalid.');

                const totalCost = Number((gameFee + cafeBill).toFixed(2));
                const oldOutstanding = session.paymentMethod === 'unpaid'
                    ? oldTotal
                    : Math.min(oldTotal, Math.max(0, Number(session.unpaidAmount) || 0));
                const paidAmount = Number((oldTotal - oldOutstanding).toFixed(2));
                const unpaidAmount = Number(Math.max(0, totalCost - paidAmount).toFixed(2));
                const paymentStatus = unpaidAmount === 0
                    ? 'paid'
                    : paidAmount > 0 ? 'partially paid' : 'unpaid';

                session.totalCost = totalCost;
                session.cafeteriaCost = Number(cafeBill.toFixed(2));
                session.unpaidAmount = unpaidAmount;
                await saveTable('sessions', sessions);

                const invoices = await getTable('invoices');
                const invoice = invoices.find(row => row.sessionId === id);
                if (invoice) {
                    invoice.charges = [
                        { description: `Game fee${session.activityName ? ` - ${session.activityName}` : ''}`, amount: Number(gameFee.toFixed(2)) },
                        ...(cafeBill > 0 ? [{ description: session.itemsSummary ? `Cafe bill - ${session.itemsSummary}` : 'Cafe bill', amount: Number(cafeBill.toFixed(2)) }] : [])
                    ];
                    invoice.subtotal = totalCost;
                    invoice.discount = 0;
                    invoice.tax = 0;
                    invoice.total = totalCost;
                    invoice.paidAmount = paidAmount;
                    invoice.balanceDue = unpaidAmount;
                    invoice.paymentStatus = paymentStatus;
                    await saveTable('invoices', invoices);
                }
                return okResponse({ success: true, totalCost, cafeAmount: Number(cafeBill.toFixed(2)), unpaidAmount, paidAmount, paymentStatus });
            }

            // POST /api/sessions/pause / resume
            if (endpoint === 'sessions/pause' && method === 'POST') {
                const sessions = await getTable('sessions');
                const sIndex = sessions.findIndex(s => s.stationId === body.stationId && s.status === 'active');
                if (sIndex !== -1) {
                    sessions[sIndex].status = 'paused';
                    sessions[sIndex].endTime = getLocalISOString();
                    await saveTable('sessions', sessions);
                }
                return okResponse({ success: true });
            }

            if (endpoint === 'sessions/resume' && method === 'POST') {
                const sessions = await getTable('sessions');
                const sIndex = sessions.findIndex(s => s.stationId === body.stationId && s.status === 'paused');
                if (sIndex !== -1) {
                    const now = new Date();
                    const pausedAt = new Date(sessions[sIndex].endTime);
                    const pauseDurMs = now.getTime() - pausedAt.getTime();
                    const oldStart = new Date(sessions[sIndex].startTime);
                    const newStart = new Date(oldStart.getTime() + pauseDurMs);
                    const tzOffset = newStart.getTimezoneOffset() * 60000;
                    sessions[sIndex].status = 'active';
                    sessions[sIndex].endTime = null;
                    sessions[sIndex].startTime = (new Date(newStart.getTime() - tzOffset)).toISOString().slice(0, -1);
                    await saveTable('sessions', sessions);
                }
                return okResponse({ success: true });
            }

            // GET /api/cafeteria-expenses
            if (endpoint === 'cafeteria-expenses' && method === 'GET') {
                const date = queryParams.get('date') || (await getSetting('currentBusinessDate')) || getLocalISOString().split('T')[0];
                const expenses = (await getTable('cafeteria_expenses')).filter(e => e.businessDate === date).sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp));
                return okResponse(expenses);
            }

            if (endpoint === 'cafeteria-expenses/all' && method === 'GET') {
                return okResponse((await getTable('cafeteria_expenses')).sort((a,b) => new Date(a.timestamp) - new Date(b.timestamp)));
            }

            if (endpoint === 'cafeteria-expenses' && method === 'POST') {
                const expenses = await getTable('cafeteria_expenses');
                const timestamp = getLocalISOString();
                expenses.push({
                    id: generateUUID(),
                    description: body.description,
                    amount: Number(body.amount),
                    paymentMethod: body.paymentMethod,
                    businessDate: (await getSetting('currentBusinessDate')) || timestamp.split('T')[0],
                    timestamp
                });
                await saveTable('cafeteria_expenses', expenses);
                return okResponse({ success: true });
            }

            if (endpoint.startsWith('cafeteria-expenses/') && method === 'DELETE') {
                const id = endpoint.split('/')[1];
                let expenses = await getTable('cafeteria_expenses');
                expenses = expenses.filter(e => e.id !== id);
                await saveTable('cafeteria_expenses', expenses);
                return okResponse({ success: true });
            }

            // GET /api/analytics
            if (endpoint === 'analytics' && method === 'GET') {
                const date = queryParams.get('date') || (await getSetting('currentBusinessDate')) || getLocalISOString().split('T')[0];
                const sessions = (await getTable('sessions')).filter(s => s.status === 'completed');
                const dailySessions = sessions.filter(s => s.businessDate === date);
                const expenses = (await getTable('cafeteria_expenses')).filter(e => e.businessDate === date);
                const allExpenses = await getTable('cafeteria_expenses');
                const history = await getTable('revenue_history');
                history.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
                const snacks = await getTable('snacks');
                const activities = await getTable('activities');

                const dailySessionsMapped = dailySessions.map(s => {
                    const act = activities.find(a => a.id === s.activityId);
                    return { ...s, activityName: act ? act.name : null };
                }).sort((a,b) => new Date(a.endTime) - new Date(b.endTime));

                let grossTotalRevenue = 0, grossCashRevenue = 0, grossGpayRevenue = 0, unpaidRevenue = 0;
                let grossGameRevenue = 0, grossCafeteriaRevenue = 0;
                const allTimeUnpaid = sessions.reduce((sum, s) => {
                    const totalCost = Math.max(0, Number(s.totalCost) || 0);
                    const outstanding = s.paymentMethod === 'unpaid'
                        ? totalCost
                        : Math.max(0, Number(s.unpaidAmount) || 0);
                    return sum + Math.min(totalCost, outstanding);
                }, 0);

                dailySessionsMapped.forEach(s => {
                    if (s.paymentMethod === 'unpaid') {
                        unpaidRevenue += (s.totalCost || 0);
                    } else {
                        const paid = Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
                        grossTotalRevenue += paid;
                        if (s.paymentMethod === 'cash') grossCashRevenue += paid;
                        if (s.paymentMethod === 'gpay') grossGpayRevenue += paid;

                        let cafeCost = 0;
                        if (s.cafeteriaCost !== null && s.cafeteriaCost !== undefined) {
                            cafeCost = s.cafeteriaCost;
                        } else if (s.stationId === 'cafe' || s.activityId === 'a_snack') {
                            cafeCost = s.totalCost || 0;
                        } else if (s.itemsSummary) {
                            const parts = s.itemsSummary.split(',');
                            parts.forEach(p => {
                                const m = p.trim().match(/^(\d+)x\s+(.+)$/);
                                if (m) {
                                    const sn = snacks.find(x => x.name.toLowerCase() === m[2].trim().toLowerCase());
                                    if (sn) cafeCost += parseInt(m[1]) * sn.price;
                                }
                            });
                        }
                        const gameCost = Math.max(0, (s.totalCost || 0) - cafeCost);
                        
                        let paidCafeCost = Math.min(cafeCost, paid);
                        let paidGameCost = paid - paidCafeCost;

                        grossGameRevenue += paidGameCost;
                        grossCafeteriaRevenue += paidCafeCost;
                    }
                });

                let totalExpenses = 0, cashExpenses = 0, gpayExpenses = 0;
                expenses.forEach(e => {
                    totalExpenses += e.amount;
                    if (e.paymentMethod === 'cash') cashExpenses += e.amount;
                    if (e.paymentMethod === 'gpay') gpayExpenses += e.amount;
                });

                let allTimeGross = 0;
                sessions.forEach(s => {
                    if (s.paymentMethod !== 'unpaid') allTimeGross += Math.max(0, (s.totalCost || 0) - (s.unpaidAmount || 0));
                });
                let allTimeExp = allExpenses.reduce((s, e) => s + e.amount, 0);
                let allTimeAdj = history.reduce((s, h) => s + h.amount, 0);
                let allTimeRevenue = allTimeGross - allTimeExp + allTimeAdj;

                const actCounts = {};
                dailySessions.forEach(s => { actCounts[s.activityId] = (actCounts[s.activityId] || 0) + 1; });
                let popular = 'None';
                let maxC = 0;
                for (const [id, count] of Object.entries(actCounts)) {
                    if (count > maxC) { maxC = count; const a = activities.find(x => x.id === id); popular = a ? a.name : 'None'; }
                }

                return okResponse({
                    totalRevenue: grossTotalRevenue,
                    cashRevenue: grossCashRevenue,
                    gpayRevenue: grossGpayRevenue,
                    unpaidRevenue,
                    allTimeUnpaid: Number(allTimeUnpaid.toFixed(2)),
                    gameRevenue: grossGameRevenue,
                    cafeteriaRevenue: grossCafeteriaRevenue,
                    allTimeRevenue,
                    grossTotalRevenue,
                    grossCashRevenue,
                    grossGpayRevenue,
                    grossCafeteriaRevenue,
                    totalExpenses,
                    cashExpenses,
                    gpayExpenses,
                    totalSessions: dailySessions.length,
                    mostPopularActivity: popular,
                    sessions: dailySessionsMapped,
                    expenses,
                    allExpensesList: allExpenses,
                    revenueHistory: history
                });
            }

            // POST /api/settings/all-time-revenue
            if (endpoint === 'settings/all-time-revenue' && method === 'POST') {
                const history = await getTable('revenue_history');
                const baseTotal = await getRevenueBaseTotal();
                const allTimeAdj = history.reduce((s, h) => s + h.amount, 0);
                const amt = body.action === 'add' ? Number(body.amount) : -Number(body.amount);
                const newValue = baseTotal + allTimeAdj + amt;
                history.push({
                    id: generateUUID(),
                    timestamp: getLocalISOString(),
                    amount: amt,
                    newValue: newValue,
                    description: body.description || (body.action === 'add' ? 'Manual Addition' : 'Manual Removal')
                });
                await saveTable('revenue_history', history);
                return okResponse({ success: true });
            }

            if (endpoint.startsWith('settings/revenue-history/') && method === 'POST') {
                const id = endpoint.split('/')[2];
                const history = await getTable('revenue_history');
                const idx = history.findIndex(h => h.id === id);
                if (idx !== -1) {
                    history[idx].amount = Number(body.amount);
                    history[idx].description = body.description;
                }
                const baseTotal = await getRevenueBaseTotal();
                history.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
                let runningTotal = baseTotal;
                history.forEach(row => {
                    runningTotal += Number(row.amount);
                    row.newValue = runningTotal;
                });
                await saveTable('revenue_history', history);
                return okResponse({ success: true });
            }
            if (endpoint.startsWith('settings/revenue-history/') && method === 'DELETE') {
                const id = endpoint.split('/')[2];
                let history = await getTable('revenue_history');
                history = history.filter(h => h.id !== id);
                const baseTotal = await getRevenueBaseTotal();
                history.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
                let runningTotal = baseTotal;
                history.forEach(row => {
                    runningTotal += Number(row.amount);
                    row.newValue = runningTotal;
                });
                await saveTable('revenue_history', history);
                return okResponse({ success: true });
            }

        } catch (err) {
            console.error("LocalDB Error:", err);
            return errorResponse(err.message || "Internal error");
        }
    }

    return originalFetch.apply(this, args);
};


