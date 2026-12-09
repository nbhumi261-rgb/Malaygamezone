const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const crypto = require('crypto');

const dbPath = path.resolve(__dirname, 'gamezone.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database', err.message);
    } else {
        console.log('Connected to the SQLite database.');
        // Enable WAL mode and optimized PRAGMAs for older Windows 7 HDDs
        db.serialize(() => {
            db.run("PRAGMA journal_mode = WAL");
            db.run("PRAGMA synchronous = NORMAL");
            db.run("PRAGMA cache_size = -10000");
            db.run("PRAGMA temp_store = MEMORY");
            db.run("PRAGMA busy_timeout = 10000");
        });
        initDb();
    }
});

// Wrapper for async queries
function rawQuery(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

function rawRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function rawGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

let operationQueue = Promise.resolve();
function enqueue(operation) {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
}

function query(sql, params = []) {
    return enqueue(() => rawQuery(sql, params));
}

function run(sql, params = []) {
    return enqueue(() => rawRun(sql, params));
}

function get(sql, params = []) {
    return enqueue(() => rawGet(sql, params));
}

function withTransaction(operation) {
    return enqueue(async () => {
        await rawRun('BEGIN IMMEDIATE TRANSACTION');
        try {
            const result = await operation({ query: rawQuery, get: rawGet, run: rawRun });
            await rawRun('COMMIT');
            return result;
        } catch (err) {
            try {
                await rawRun('ROLLBACK');
            } catch (rollbackError) {
                console.error('Failed to roll back database transaction:', rollbackError.message);
            }
            throw err;
        }
    });
}

// Optimized, linear, and non-destructive initialization for Windows 7 / Node v13.14
async function initDb() {
    try {
        // 1. Create Stations table
        await run(`CREATE TABLE IF NOT EXISTS stations (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            isOccupied INTEGER DEFAULT 0
        )`);

        // 2. Create Sessions table
        await run(`CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            stationId TEXT NOT NULL,
            activityId TEXT NOT NULL,
            playerName TEXT,
            plannedDuration INTEGER,
            startTime TEXT NOT NULL,
            endTime TEXT,
            durationMinutes INTEGER,
            totalCost REAL,
            status TEXT DEFAULT 'active',
            itemsSummary TEXT,
            businessDate TEXT,
            paymentMethod TEXT DEFAULT 'cash',
            unpaidAmount REAL DEFAULT 0
        )`);

        // Safely add missing columns to sessions if they don't exist yet (non-destructive)
        try { await run("ALTER TABLE sessions ADD COLUMN itemsSummary TEXT"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN businessDate TEXT"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN paymentMethod TEXT DEFAULT 'cash'"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN unpaidAmount REAL DEFAULT 0"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN activityLog TEXT"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN playerPhone TEXT"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN cafeteriaCost REAL DEFAULT NULL"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN playerId TEXT"); } catch (e) { }
        try { await run("ALTER TABLE sessions ADD COLUMN gameBreakdown TEXT"); } catch (e) { }

        await run(`CREATE TABLE IF NOT EXISTS players (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            photoUrl TEXT DEFAULT '',
            phone TEXT DEFAULT '',
            email TEXT DEFAULT '',
            team TEXT DEFAULT '',
            joinedAt TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            createdAt TEXT NOT NULL,
            updatedAt TEXT NOT NULL
        )`);

        await run(`CREATE TABLE IF NOT EXISTS invoices (
            id TEXT PRIMARY KEY,
            invoiceNumber TEXT NOT NULL UNIQUE,
            sessionId TEXT NOT NULL UNIQUE,
            playerId TEXT,
            invoiceDate TEXT NOT NULL,
            total REAL NOT NULL,
            paymentStatus TEXT NOT NULL,
            snapshot TEXT NOT NULL
        )`);
        await run("CREATE INDEX IF NOT EXISTS idx_invoices_playerId ON invoices(playerId)");

        const unlinkedSessions = await query(
            "SELECT id, playerName, playerPhone, startTime FROM sessions WHERE playerId IS NULL AND stationId != 'cafe' ORDER BY startTime ASC"
        );
        for (const session of unlinkedSessions) {
            const enteredName = (session.playerName || '').trim();
            const isGuest = !enteredName || /^(guest|walk-in)$/i.test(enteredName);
            const name = isGuest ? 'Guest Player' : enteredName;
            const phone = isGuest ? '' : (session.playerPhone || '').trim();
            let player = await get(
                "SELECT id FROM players WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND TRIM(COALESCE(phone, '')) = ? LIMIT 1",
                [name, phone]
            );
            if (!player) {
                const id = typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : crypto.randomBytes(16).toString('hex');
                const joinedAt = (session.startTime || '').slice(0, 10);
                const timestamp = new Date().toISOString();
                await run(
                    "INSERT INTO players (id, name, phone, joinedAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
                    [id, name, phone, joinedAt, timestamp, timestamp]
                );
                player = { id };
            }
            await run(
                'UPDATE sessions SET playerId = ?, playerName = ?, playerPhone = ? WHERE id = ?',
                [player.id, name, phone, session.id]
            );
        }

        // Populate missing businessDate and paymentMethod on legacy entries
        await run("UPDATE sessions SET businessDate = substr(startTime, 1, 10) WHERE businessDate IS NULL");
        await run("UPDATE sessions SET paymentMethod = 'cash' WHERE paymentMethod IS NULL");
        await run("UPDATE sessions SET unpaidAmount = 0 WHERE unpaidAmount IS NULL");
        await run("UPDATE sessions SET unpaidAmount = 0 WHERE paymentMethod IN ('cash', 'gpay') AND unpaidAmount > 0");
        await run("UPDATE sessions SET unpaidAmount = totalCost WHERE paymentMethod = 'unpaid' AND (unpaidAmount IS NULL OR unpaidAmount != totalCost)");

        // Add indices for fast lookups on Windows 7 HDDs
        await run("CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status)");
        await run("CREATE INDEX IF NOT EXISTS idx_sessions_stationId ON sessions(stationId)");
        await run("CREATE INDEX IF NOT EXISTS idx_sessions_businessDate ON sessions(businessDate)");

        // Migrate legacy station categories from 'table' to 'table_5x10'
        await run("UPDATE stations SET type = 'table_5x10' WHERE type = 'table'");

        // 3. Create Settings table
        await run(`CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        )`);

        // 4. Create Activities table
        await run(`CREATE TABLE IF NOT EXISTS activities (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            price REAL NOT NULL,
            durationMinutes INTEGER NOT NULL,
            category TEXT NOT NULL
        )`);

        // Migrate legacy activity categories from 'table' to 'table_5x10'
        await run("UPDATE activities SET category = 'table_5x10' WHERE category = 'table'");

        // Seed/Update default activities efficiently with INSERT OR REPLACE (avoids dropping table)
        const defaultActivities = [
            ["a1", "Pool (25 Min)", 60.0, 25, "table_5x10"],
            ["a2", "Shot Clock (Century)", 100.0, 30, "table_5x10"],
            ["a3", "Shot Clock (Century)", 100.0, 30, "table_6x12"],
            ["a4", "Cricket", 200.0, 45, "table_5x10"],
            ["a5", "Cricket", 200.0, 45, "table_6x12"],
            ["a6", "Safal (1 Frame)", 100.0, 30, "table_5x10"],
            ["a7", "Safal (1 Frame)", 100.0, 30, "table_6x12"],
            ["a8", "Snooker", 70.0, 25, "table_5x10"],
            ["a9", "Snooker", 100.0, 30, "table_6x12"],
            ["a10", "RD", 120.0, 30, "table_6x12"],
            ["a11", "RD", 90.0, 30, "table_5x10"],
            ["a12", "Ps5 - 1 Player", 60.0, 30, "console"],
            ["a13", "Ps5 - 2 Player", 100.0, 30, "console"],
            ["a14", "Ps5 - 3 Player", 130.0, 30, "console"],
            ["a15", "Ps5 - 4 Player", 150.0, 30, "console"],
            ["a16", "Ps5 - 1 Player", 100.0, 60, "console"],
            ["a17", "Ps5 - 2 Player", 150.0, 60, "console"],
            ["a18", "Ps5 - 3 Player", 200.0, 60, "console"],
            ["a19", "Ps5 - 4 Player", 250.0, 60, "console"],
            ["a20", "Pool (1 Frame)", 30.0, 10, "table_5x10"],
            ["a21", "Shot Clock (Half Century)", 70.0, 15, "table_5x10"],
            ["a22", "Shot Clock (Half Century)", 70.0, 15, "table_6x12"],
            ["a23", "Snooker", 120.0, 30, "table_xingpai_6x12"],
            ["a24", "RD", 140.0, 30, "table_xingpai_6x12"],
            ["a25", "Safal (1 Frame)", 120.0, 30, "table_xingpai_6x12"],
            ["a26", "Cricket", 220.0, 45, "table_xingpai_6x12"],
            ["a27", "Shot Clock (Half Century)", 90.0, 15, "table_xingpai_6x12"],
            ["a28", "Shot Clock (Century)", 120.0, 30, "table_xingpai_6x12"],
            ["a29", "PC Gaming (30 Min)", 90.0, 30, "pc"],
            ["a30", "PC Gaming (60 Min)", 150.0, 60, "pc"],
            ["a31", "PC Gaming Online (60 Min)", 150.0, 60, "pc"],
            ["a32", "PC Gaming (120 Min)", 250.0, 120, "pc"],
            ["a33", "PC Gaming (180 Min)", 350.0, 180, "pc"],
            ["a34", "Steering Wheel - PS5 (30 Min)", 120.0, 30, "steering_wheel"],
            ["a35", "Steering Wheel - PS5 (60 Min)", 200.0, 60, "steering_wheel"],
            ["a36", "Steering Wheel - PC (30 Min)", 150.0, 30, "steering_wheel"],
            ["a37", "Steering Wheel - PC (60 Min)", 220.0, 60, "steering_wheel"]
        ];

        // Insert or replace in a single transaction (highly efficient for older HDDs)
        await run("BEGIN TRANSACTION");
        for (const act of defaultActivities) {
            await run("INSERT OR REPLACE INTO activities (id, name, price, durationMinutes, category) VALUES (?, ?, ?, ?, ?)", act);
        }
        await run("COMMIT");
        console.log("Activities table seeded.");

        // 5. Create Snacks table
        await run(`CREATE TABLE IF NOT EXISTS snacks (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            price REAL NOT NULL,
            category TEXT NOT NULL
        )`);

        // Seed/Update snacks menu efficiently with INSERT OR REPLACE
        const snacksMenu = [
            ["sn1", "Tea", 20.0, "drinks"],
            ["sn2", "Masala Tea", 25.0, "drinks"],
            ["sn3", "Coffee", 30.0, "drinks"],
            ["sn4", "Born (Bournvita)", 30.0, "drinks"],
            ["sn5", "Samosa", 15.0, "snacks"],
            ["sn6", "Chinese Samosa", 20.0, "snacks"],
            ["sn7", "Chinese Roll", 15.0, "snacks"],
            ["sn8", "Bread Pakoda", 15.0, "snacks"],
            ["sn9", "Maggie", 50.0, "maggie"],
            ["sn10", "Cheese Maggie", 100.0, "maggie"],
            ["sn11", "Vegetable Maggie", 80.0, "maggie"],
            ["sn12", "Cheese Vegetable Maggie", 80.0, "maggie"],
            ["sn13", "Cold Drink (S)", 20.0, "drinks"],
            ["sn14", "Cold Drink (M)", 30.0, "drinks"],
            ["sn16", "Butter Milk", 20.0, "drinks"],
            ["sn17", "Water (S)", 10.0, "drinks"],
            ["sn18", "Water (M)", 20.0, "drinks"],
            ["sn19", "Veg. Grilled Sandwich", 70.0, "sandwiches"],
            ["sn20", "Veg. Cheese Grilled Sandwich", 90.0, "sandwiches"],
            ["sn21", "Bread Butter", 30.0, "sandwiches"],
            ["sn22", "Bread Butter Toast", 50.0, "sandwiches"],
            ["sn23", "Cigarette", 15.0, "other"],
            ["sn24", "Cigarette", 30.0, "other"],
            ["sn25", "Puff", 15.0, "snacks"],
            ["sn26", "Chinese Puff", 20.0, "snacks"],
            ["sn27", "Cheese Puff", 40.0, "snacks"],
            ["sn28", "Chinese Cheese Puff", 50.0, "snacks"],
            ["sn29", "Bread Butter Cheese", 40.0, "sandwiches"],
            ["sn30", "Bread Butter Toast Cheese", 60.0, "sandwiches"],
            ["sn31", "Basket Puri (6 Pieces)", 60.0, "snacks"],
            ["sn32", "Garlic Bread (2 Pieces)", 50.0, "pizza"],
            ["sn33", "Garlic Bread (4 Pieces)", 90.0, "pizza"],
            ["sn34", "Margherita Pizza", 90.0, "pizza"],
            ["sn35", "Veg. Pizza", 110.0, "pizza"],
            ["sn36", "Veg. Maggie Pizza", 130.0, "pizza"],
            ["sn37", "Veg. Maggie Cheese Pizza", 150.0, "pizza"],
            ["sn38", "Mini Margarita Pizza", 49.0, "pizza"],
            ["sn39", "Pizza Sandwich", 69.0, "sandwiches"],
            ["sn40", "Maggie Sandwich (2 Pieces)", 99.0, "sandwiches"],
            ["sn41", "Extra Cheese", 20.0, "other"],
            ["sn42", "Combo: Veg Grill + Bread + 2 Drinks", 119.0, "combos"],
            ["sn43", "Combo: 2 Tea + 2 Samosa", 69.0, "combos"],
            ["sn44", "Combo: Margarita + Garlic Bread + 2 Drinks", 169.0, "combos"],
            ["sn45", "Combo: Cheese Maggie Pizza + Margarita + 2 Drinks", 249.0, "combos"],
            ["sn46", "Combo: Cheese + Veg Maggie + 2 Drinks", 119.0, "combos"],
            ["sn47", "Soft Drink Tin (S)", 50.0, "drinks"],
            ["sn48", "Soft Drink Tin (L)", 60.0, "drinks"],
            ["sn49", "Red Bull", 130.0, "drinks"]
        ];

        await run("BEGIN TRANSACTION");
        for (const snack of snacksMenu) {
            await run("INSERT OR REPLACE INTO snacks (id, name, price, category) VALUES (?, ?, ?, ?)", snack);
        }
        await run("COMMIT");
        console.log("Snacks table seeded.");

        // Cold Drink (Large) discontinued - merged into resized S/M tiers
        await run("DELETE FROM snacks WHERE id = 'sn15'");

        // 6. Migrate legacy sessions pointing to old GUIDs to the new s1-s5 IDs
        await run("UPDATE sessions SET stationId = 's1' WHERE stationId = 'aab29152-1a4c-4c26-8a21-e7c51b2214c8'");
        await run("UPDATE sessions SET stationId = 's2' WHERE stationId = '2eed28e1-2700-4339-a508-251d7eea8a99'");
        await run("UPDATE sessions SET stationId = 's3' WHERE stationId = 'b98988da-ed0a-407c-91e2-29659890f4cf'");
        await run("UPDATE sessions SET stationId = 's4' WHERE stationId = 'af50c110-458d-4827-8517-bfec39465a1b'");
        await run("UPDATE sessions SET stationId = 's5' WHERE stationId = 'ff94e769-6598-43d0-8294-5ce1d74413b0'");

        // Delete legacy station records
        await run("DELETE FROM stations WHERE id IN ('aab29152-1a4c-4c26-8a21-e7c51b2214c8', '2eed28e1-2700-4339-a508-251d7eea8a99', 'b98988da-ed0a-407c-91e2-29659890f4cf', 'af50c110-458d-4827-8517-bfec39465a1b', 'ff94e769-6598-43d0-8294-5ce1d74413b0')");

        // 7. Seed/Update default stations (atomic, non-destructive)
        const defaultStations = [
            ["s1", "PS5 FAT", "console", 0],
            ["s2", "PS5 SLIM", "console", 0],
            ["s3", "Snooker 6x12", "table_6x12", 0],
            ["s4", "Snooker 5x10 MARB", "table_5x10", 0],
            ["s5", "Snooker 5x10 SLATE", "table_5x10", 0],
            ["s6", "Xing Pai 6x12", "table_xingpai_6x12", 0],
            ["s7", "PC 1", "pc", 0],
            ["s8", "Steering Wheel", "steering_wheel", 0]
        ];

        await run("BEGIN TRANSACTION");
        for (const st of defaultStations) {
            await run("INSERT OR IGNORE INTO stations (id, name, type, isOccupied) VALUES (?, ?, ?, ?)", st);
            await run("UPDATE stations SET name = ?, type = ? WHERE id = ?", [st[1], st[2], st[0]]);
        }
        await run("COMMIT");
        console.log("Stations seeded.");

        // 8. Create Cafeteria Expenses table
        await run(`CREATE TABLE IF NOT EXISTS cafeteria_expenses (
            id TEXT PRIMARY KEY,
            description TEXT NOT NULL,
            amount REAL NOT NULL,
            paymentMethod TEXT NOT NULL,
            businessDate TEXT NOT NULL,
            timestamp TEXT NOT NULL
        )`);
        await run("CREATE INDEX IF NOT EXISTS idx_cafeteria_expenses_businessDate ON cafeteria_expenses(businessDate)");
        console.log("Cafeteria expenses table initialized.");

        // 9. Create Revenue History table
        await run(`CREATE TABLE IF NOT EXISTS revenue_history (
            id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            amount REAL NOT NULL,
            newValue REAL NOT NULL,
            description TEXT NOT NULL
        )`);
        console.log("Revenue history table initialized.");

    } catch (err) {
        console.error("Error initializing database:", err);
    }
}

module.exports = { db, query, run, get, withTransaction };
