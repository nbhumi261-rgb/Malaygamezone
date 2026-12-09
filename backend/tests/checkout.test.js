const test = require('node:test');
const assert = require('node:assert/strict');
const { completeCheckout } = require('../checkout');

function createMemoryDatabase() {
    const state = {
        session: {
            id: 'session-1',
            stationId: 'station-1',
            playerId: 'player-1',
            playerName: 'Alex',
            playerPhone: '555-0100',
            activityId: 'pool',
            activityName: 'Pool',
            stationName: 'Table 1',
            startTime: '2026-03-01T10:00:00',
            totalCost: 60,
            cafeteriaCost: 0,
            status: 'active'
        },
        player: { id: 'player-1', name: 'Alex', phone: '555-0100', email: '' },
        invoices: [],
        commands: []
    };

    const database = {
        state,
        async withTransaction(operation) {
            const originalSession = { ...state.session };
            const invoiceCount = state.invoices.length;
            state.commands.push('BEGIN');
            try {
                const result = await operation({ get: database.get, run: database.run });
                state.commands.push('COMMIT');
                return result;
            } catch (error) {
                state.session = originalSession;
                state.invoices.length = invoiceCount;
                state.commands.push('ROLLBACK');
                throw error;
            }
        },
        async get(sql, params) {
            if (sql.includes('FROM invoices WHERE sessionId')) {
                return state.invoices.find(invoice => invoice.sessionId === params[0]);
            }
            if (sql.includes('FROM sessions s')) {
                return state.session.status === 'active' || state.session.status === 'paused'
                    ? { ...state.session }
                    : undefined;
            }
            if (sql.includes('FROM players WHERE id')) return state.player;
            return undefined;
        },
        async run(sql, params = []) {
            state.commands.push(sql.trim().split(/\s+/)[0]);
            if (sql.startsWith('UPDATE sessions SET endTime')) {
                if (!['active', 'paused'].includes(state.session.status)) return { changes: 0 };
                [state.session.endTime, state.session.durationMinutes, state.session.paymentMethod, state.session.unpaidAmount] = params;
                state.session.status = 'completed';
                return { changes: 1 };
            }
            if (sql.startsWith('INSERT INTO invoices')) {
                const [id, invoiceNumber, sessionId, playerId, invoiceDate, total, paymentStatus, snapshot] = params;
                state.invoices.push({ id, invoiceNumber, sessionId, playerId, invoiceDate, total, paymentStatus, snapshot });
            }
            return { changes: 1 };
        }
    };
    return database;
}

const checkoutOptions = {
    generateUUID: () => 'abcdef12-0000-0000-0000-000000000000',
    getLocalISOString: () => '2026-03-01T10:30:00'
};

test('checkout completes a session and persists one player-linked invoice', async () => {
    const database = createMemoryDatabase();
    const result = await completeCheckout({
        stationId: 'station-1',
        sessionId: 'session-1',
        paymentMethod: 'cash'
    }, database, checkoutOptions);

    assert.equal(result.success, true);
    assert.equal(result.invoice.player.id, 'player-1');
    assert.equal(result.invoice.session.durationMinutes, 30);
    assert.equal(database.state.session.status, 'completed');
    assert.equal(database.state.invoices.length, 1);
    assert.ok(database.state.commands.includes('COMMIT'));
});

test('repeated checkout returns the saved invoice without creating a second charge', async () => {
    const database = createMemoryDatabase();
    const first = await completeCheckout({
        stationId: 'station-1',
        sessionId: 'session-1',
        paymentMethod: 'cash'
    }, database, checkoutOptions);
    const second = await completeCheckout({
        stationId: 'station-1',
        sessionId: 'session-1',
        paymentMethod: 'unpaid',
        unpaidAmount: 60
    }, database, checkoutOptions);

    assert.equal(database.state.invoices.length, 1);
    assert.equal(second.alreadyCompleted, true);
    assert.equal(second.invoice.invoiceNumber, first.invoice.invoiceNumber);
    assert.equal(second.invoice.paymentStatus, 'paid');
});

test('invalid session times roll back without completing or invoicing the session', async () => {
    const database = createMemoryDatabase();
    database.state.session.startTime = '';

    await assert.rejects(
        completeCheckout({
            stationId: 'station-1',
            sessionId: 'session-1'
        }, database, checkoutOptions),
        { statusCode: 400 }
    );
    assert.equal(database.state.session.status, 'active');
    assert.equal(database.state.invoices.length, 0);
    assert.ok(database.state.commands.includes('ROLLBACK'));
});
