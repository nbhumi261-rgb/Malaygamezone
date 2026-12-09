import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvoiceSnapshot } from '../src/invoiceUtils.js';

const session = {
  id: 'session-1',
  playerId: 'player-1',
  playerName: 'Alex',
  activityName: 'Pool',
  stationId: 's1',
  startTime: '2026-03-01T10:00:00',
  totalCost: 150,
  cafeteriaCost: 30,
  itemsSummary: '2x Tea',
  paymentMethod: 'unpaid',
  unpaidAmount: 150
};

test('builds a local-storage invoice with actual duration, recorded items, and payment status', () => {
  const invoice = createInvoiceSnapshot({
    session,
    player: { id: 'player-1', name: 'Alex Player', phone: '555-0100' },
    stationName: 'PS5',
    endTime: '2026-03-01T10:42:30',
    invoiceNumber: 'GZ-20260301-ABC123',
    issuedAt: '2026-03-01T10:42:31'
  });

  assert.equal(invoice.session.durationMinutes, 42.5);
  assert.deepEqual(invoice.charges.map(charge => charge.amount), [120, 30]);
  assert.equal(invoice.total, 150);
  assert.equal(invoice.balanceDue, 150);
  assert.equal(invoice.paymentStatus, 'unpaid');
});

test('rejects invalid session data rather than creating a plausible invoice', () => {
  assert.throws(() => createInvoiceSnapshot({
    session: { ...session, startTime: '' },
    endTime: '2026-03-01T10:10:00',
    invoiceNumber: 'GZ-1',
    issuedAt: '2026-03-01T10:10:00'
  }), /start time/);
});
