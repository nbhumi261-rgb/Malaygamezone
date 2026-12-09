function parseBreakdown(value) {
  if (!value) return null;
  try {
    const breakdown = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(breakdown)) return null;
    return breakdown.map(game => ({
      activityId: game.activityId || null,
      name: String(game.name || game.activityName || game.activityId || 'Game'),
      amount: game.amount !== null && game.amount !== undefined && Number.isFinite(Number(game.amount))
        ? Number(game.amount)
        : null,
      durationMinutes: game.durationMinutes !== null && game.durationMinutes !== undefined
        && Number.isFinite(Number(game.durationMinutes))
        ? Number(game.durationMinutes)
        : null
    }));
  } catch (error) {
    return null;
  }
}

export function getGameBreakdown(session, currentActivityName) {
  const savedBreakdown = parseBreakdown(session.gameBreakdown);
  if (savedBreakdown && savedBreakdown.length) return savedBreakdown;

  const breakdown = [];
  const historyPattern = /([^,]+?)\s+\((\d+(?:\.\d+)?)m\)/g;
  let match;
  while ((match = historyPattern.exec(String(session.activityLog || '')))) {
    breakdown.push({
      activityId: null,
      name: match[1].trim(),
      amount: null,
      durationMinutes: Number(match[2])
    });
  }

  if (currentActivityName) {
    breakdown.push({
      activityId: session.activityId || null,
      name: currentActivityName,
      amount: !breakdown.length && !session.itemsSummary
        ? Math.max(0, Number(session.totalCost || 0) - Number(session.cafeteriaCost || 0))
        : null,
      durationMinutes: null
    });
  }
  return breakdown;
}

export function addExtensionToCurrentGame(breakdown, addedCost) {
  const updated = breakdown.map(game => ({ ...game }));
  const currentGame = updated[updated.length - 1];
  if (currentGame && currentGame.amount !== null) {
    currentGame.amount = Number((currentGame.amount + Number(addedCost)).toFixed(2));
  }
  return updated;
}

export function finishCurrentGame(breakdown, durationMinutes) {
  const updated = breakdown.map(game => ({ ...game }));
  const currentGame = updated[updated.length - 1];
  if (currentGame) currentGame.durationMinutes = Number(durationMinutes.toFixed(2));
  return updated;
}
