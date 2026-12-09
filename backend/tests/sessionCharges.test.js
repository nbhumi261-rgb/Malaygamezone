const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateSessionChargeUpdate } = require('../sessionCharges');

test('updates game and cafe charges while preserving the amount already paid', () => {
    const update = calculateSessionChargeUpdate({
        totalCost: 150,
        unpaidAmount: 30,
        paymentMethod: 'cash',
        activityName: 'Pool',
        itemsSummary: '2x Tea'
    }, { gameFee: 100, cafeBill: 60 });

    assert.equal(update.totalCost, 160);
    assert.equal(update.cafeAmount, 60);
    assert.equal(update.unpaidAmount, 40);
    assert.equal(update.paidAmount, 120);
    assert.equal(update.paymentStatus, 'partially paid');
    assert.deepEqual(update.charges.map(charge => charge.amount), [100, 60]);
});

test('an unpaid session remains fully unpaid after its charges are edited', () => {
    const update = calculateSessionChargeUpdate({
        totalCost: 150,
        unpaidAmount: 0,
        paymentMethod: 'unpaid'
    }, { gameFee: 120, cafeBill: 25 });

    assert.equal(update.totalCost, 145);
    assert.equal(update.unpaidAmount, 145);
    assert.equal(update.paidAmount, 0);
    assert.equal(update.paymentStatus, 'unpaid');
});

test('rejects invalid session charges', () => {
    assert.throws(() => calculateSessionChargeUpdate(
        { totalCost: 100 },
        { gameFee: -1, cafeBill: 20 }
    ), /Game fee/);
});
