const test = require('node:test');
const assert = require('node:assert/strict');
const {
    getGameBreakdown,
    addExtensionToCurrentGame,
    finishCurrentGame
} = require('../gameBreakdown');

test('preserves per-game prices and duration through extensions and checkout', () => {
    const session = {
        gameBreakdown: JSON.stringify([
            { activityId: 'pool', name: 'Pool', amount: 60, durationMinutes: 25 },
            { activityId: 'snooker', name: 'Snooker', amount: 100, durationMinutes: null }
        ])
    };
    const extended = addExtensionToCurrentGame(getGameBreakdown(session), 25);
    const finished = finishCurrentGame(extended, 18.5);

    assert.deepEqual(finished.map(game => game.amount), [60, 125]);
    assert.deepEqual(finished.map(game => game.durationMinutes), [25, 18.5]);
});

test('does not invent legacy per-game charges when only combined game totals exist', () => {
    const breakdown = getGameBreakdown({
        activityId: 'snooker',
        activityLog: 'Pool (25m)',
        totalCost: 200
    }, 'Snooker');

    assert.deepEqual(breakdown.map(game => game.amount), [null, null]);
    assert.deepEqual(breakdown.map(game => game.name), ['Pool', 'Snooker']);
});
