const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateInvoice } = require('../invoiceUtils');

const baseSession = {
    id: 'session-1',
    playerId: 'player-1',
    playerName: 'Alex',
    playerPhone: '555-0100',
    activityId: 'activity-1',
    activityName: 'Pool',
    stationId: 'station-1',
    startTime: '2026-03-01T10:00:00',
    totalCost: 150,
    cafeteriaCost: 30,
    itemsSummary: '2x Tea',
    paymentMethod: 'cash',
    unpaidAmount: 0
};

test('creates an itemized invoice using actual timestamps and recorded charges', () => {
    const invoice = calculateInvoice({
        session: baseSession,
        player: { name: 'Alex Player', phone: '555-0100', email: 'alex@example.com' },
        stationName: 'PS5',
        endTime: '2026-03-01T10:42:30',
        invoiceNumber: 'GZ-20260301-ABC123',
        issuedAt: '2026-03-01T10:42:31'
    });

    assert.equal(invoice.session.durationMinutes, 42.5);
    assert.deepEqual(invoice.charges.map(charge => charge.amount), [120, 30]);
    assert.equal(invoice.total, 150);
    assert.equal(invoice.player.name, 'Alex Player');
    assert.equal(invoice.session.stationName, 'PS5');
    assert.equal(invoice.paymentStatus, 'paid');
});

test('reports outstanding balance and does not invent a cafeteria split when missing', () => {
    const invoice = calculateInvoice({
        session: { ...baseSession, cafeteriaCost: null, paymentMethod: 'unpaid', unpaidAmount: 150 },
        endTime: '2026-03-01T10:10:00',
        invoiceNumber: 'GZ-1',
        issuedAt: '2026-03-01T10:10:00'
    });

    assert.equal(invoice.charges.length, 1);
    assert.match(invoice.charges[0].description, /2x Tea/);
    assert.equal(invoice.balanceDue, 150);
    assert.equal(invoice.paymentStatus, 'unpaid');
});

test('rejects missing, invalid, reversed, or inconsistent session data', () => {
    const makeInvoice = (session, endTime) => calculateInvoice({
        session,
        endTime,
        invoiceNumber: 'GZ-1',
        issuedAt: '2026-03-01T10:00:00'
    });

    assert.throws(() => makeInvoice({ ...baseSession, startTime: '' }, '2026-03-01T10:10:00'), /start time/);
    assert.throws(() => makeInvoice(baseSession, 'not-a-date'), /end time/);
    assert.throws(() => makeInvoice(baseSession, '2026-03-01T09:00:00'), /earlier/);
    assert.throws(() => makeInvoice({ ...baseSession, cafeteriaCost: 151 }, '2026-03-01T10:10:00'), /exceed/);
});
