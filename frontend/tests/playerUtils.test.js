import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlayerSummaries, getOutstandingAmount, getPaidAmount, getSessionGameDetails } from '../src/playerUtils.js';

test('calculates paid and outstanding amounts from recorded session payment fields', () => {
  assert.equal(getOutstandingAmount({ totalCost: 100, paymentMethod: 'unpaid', unpaidAmount: 100 }), 100);
  assert.equal(getPaidAmount({ totalCost: 100, paymentMethod: 'unpaid', unpaidAmount: 100 }), 0);
  assert.equal(getOutstandingAmount({ totalCost: 100, paymentMethod: 'cash', unpaidAmount: 25 }), 25);
  assert.equal(getPaidAmount({ totalCost: 100, paymentMethod: 'cash', unpaidAmount: 25 }), 75);
  assert.equal(getOutstandingAmount({ totalCost: 50, paymentMethod: 'gpay' }), 0);
});

test('aggregates all linked records, keeps zero-balance players, and sorts by highest balance', () => {
  const players = [
    { id: 'zero', name: 'Zero Balance', phone: '' },
    { id: 'owing', name: 'A Player', phone: '123' }
  ];
  const sessions = [
    { id: 'paid', playerId: 'owing', totalCost: 80, paymentMethod: 'cash', unpaidAmount: 0, endTime: '2026-02-01' },
    { id: 'part-paid', playerId: 'owing', totalCost: 100, paymentMethod: 'gpay', unpaidAmount: 20, endTime: '2026-03-01' },
    { id: 'legacy', playerName: 'A Player', playerPhone: '123', totalCost: 40, paymentMethod: 'unpaid', unpaidAmount: 40, endTime: '2026-01-01' },
    { id: 'zero-paid', playerId: 'zero', totalCost: 30, paymentMethod: 'cash', unpaidAmount: 0 }
  ];

  const [owing, zero] = buildPlayerSummaries(players, sessions);
  assert.equal(owing.id, 'owing');
  assert.equal(owing.history.length, 3);
  assert.equal(owing.totalPaid, 160);
  assert.equal(owing.totalOutstanding, 60);
  assert.equal(zero.totalOutstanding, 0);
  assert.equal(zero.history.length, 1);
});

test('does not attach walk-in records to a player dossier', () => {
  const [player] = buildPlayerSummaries(
    [{ id: 'p1', name: 'Guest', phone: '' }],
    [{ id: 's1', playerName: 'Guest', totalCost: 20, paymentMethod: 'unpaid' }]
  );
  assert.equal(player.history.length, 0);
});

test('shows switched and final games for paid or unpaid sessions', () => {
  assert.deepEqual(getSessionGameDetails({
    stationId: 's1',
    activityLog: 'Pool (25m), Cricket (30m)',
    activityName: 'Snooker',
    durationMinutes: 18
  }), [
    { name: 'Pool', durationMinutes: 25, amount: null },
    { name: 'Cricket', durationMinutes: 30, amount: null },
    { name: 'Snooker', durationMinutes: 18, amount: null }
  ]);
  assert.deepEqual(getSessionGameDetails({
    stationId: 's1',
    activityName: 'Pool',
    durationMinutes: 20,
    paymentMethod: 'cash'
  }), [{ name: 'Pool', durationMinutes: 20, amount: null }]);
  assert.deepEqual(getSessionGameDetails({ stationId: 'cafe', activityId: 'a_snack' }), []);
});

test('links anonymous guest sessions to the Guest Player dossier', () => {
  const [guest] = buildPlayerSummaries(
    [{ id: 'guest-player', name: 'Guest Player', phone: '' }],
    [{ id: 'anonymous-session', playerId: 'guest-player', playerName: 'Guest Player', totalCost: 60, paymentMethod: 'cash' }]
  );
  assert.equal(guest.name, 'Guest Player');
  assert.equal(guest.history.length, 1);
  assert.equal(guest.totalPaid, 60);
});

test('uses saved per-game charges and leaves unavailable legacy itemization unclaimed', () => {
  assert.deepEqual(getSessionGameDetails({
    stationId: 's3',
    stationName: 'Snooker 6x12',
    totalCost: 460,
    gameBreakdown: JSON.stringify([
      { activityId: 'snooker', name: 'Snooker', amount: 360, durationMinutes: 45 },
      { activityId: 'snooker', name: 'Snooker', amount: 100, durationMinutes: 20 }
    ])
  }), [
    { name: 'Snooker', durationMinutes: 45, amount: 360 },
    { name: 'Snooker', durationMinutes: 20, amount: 100 }
  ]);
  assert.deepEqual(getSessionGameDetails({
    stationId: 's3',
    activityLog: 'Snooker (45m)',
    activityName: 'Snooker',
    itemsSummary: '2x Tea',
    totalCost: 500,
    durationMinutes: 20
  }), [
    { name: 'Snooker', durationMinutes: 45, amount: null },
    { name: 'Snooker', durationMinutes: 20, amount: null }
  ]);
});
