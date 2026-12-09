export function getOutstandingAmount(session) {
  const totalCost = Math.max(0, Number(session.totalCost) || 0);
  const outstanding = session.paymentMethod === 'unpaid'
    ? totalCost
    : Math.max(0, Number(session.unpaidAmount) || 0);
  return Math.min(totalCost, outstanding);
}

export function getPaidAmount(session) {
  return Math.max(0, (Number(session.totalCost) || 0) - getOutstandingAmount(session));
}

export function getSessionGameDetails(session) {
  if (!session || session.stationId === 'cafe' || session.activityId === 'a_snack') return [];

  let games = [];
  if (session.gameBreakdown) {
    try {
      const savedGames = typeof session.gameBreakdown === 'string'
        ? JSON.parse(session.gameBreakdown)
        : session.gameBreakdown;
      if (Array.isArray(savedGames)) {
        games = savedGames.map(game => ({
          name: String(game.name || game.activityName || game.activityId || 'Game').trim(),
          durationMinutes: game.durationMinutes !== null && game.durationMinutes !== undefined
            && Number.isFinite(Number(game.durationMinutes)) ? Number(game.durationMinutes) : null,
          amount: game.amount !== null && game.amount !== undefined
            && Number.isFinite(Number(game.amount)) ? Number(game.amount) : null
        }));
      }
    } catch (error) {
      games = [];
    }
  }

  if (!games.length) {
    const log = String(session.activityLog || '');
    const gamePattern = /([^,]+?)\s+\((\d+(?:\.\d+)?)m\)/g;
    let match;
    while ((match = gamePattern.exec(log))) {
      games.push({ name: match[1].trim(), durationMinutes: Number(match[2]), amount: null });
    }
    const currentGame = String(session.activityName || '').trim();
    if (currentGame) {
      games.push({
        name: currentGame,
        durationMinutes: Number.isFinite(Number(session.durationMinutes))
          ? Number(session.durationMinutes)
          : null,
        amount: null
      });
    } else if (!games.length) {
      games.push({
        name: 'Game session',
        durationMinutes: Number(session.durationMinutes) || null,
        amount: null
      });
    }
  }

  const hasSessionTotal = session.totalCost !== null && session.totalCost !== undefined
    && Number.isFinite(Number(session.totalCost));
  const gameTotal = !hasSessionTotal
    ? null
    : session.cafeteriaCost === null || session.cafeteriaCost === undefined
      ? (session.itemsSummary ? null : Math.max(0, Number(session.totalCost)))
      : Math.max(0, Number(session.totalCost) - Number(session.cafeteriaCost || 0));
  const knownAmount = games.reduce((sum, game) => sum + (game.amount === null ? 0 : game.amount), 0);
  const unitemizedAmount = gameTotal === null
    ? 0
    : Number((gameTotal - knownAmount).toFixed(2));
  if (unitemizedAmount > 0) {
    if (games.length === 1 && games[0].amount === null) {
      games[0].amount = unitemizedAmount;
    } else {
      games.push({
        name: 'Earlier game charges / adjustments',
        durationMinutes: null,
        amount: unitemizedAmount,
        isAdjustment: true
      });
    }
  }
  return games;
}

function playerMatchKey(name, phone) {
  const normalizedName = String(name || '').trim().toLocaleLowerCase();
  const normalizedPhone = String(phone || '').trim();
  if (!normalizedName || /^(guest|walk-in)$/.test(normalizedName)) return '';
  return `${normalizedName}\u0000${normalizedPhone}`;
}

export function buildPlayerSummaries(players, sessions) {
  const keysById = new Map(players.map(player => [
    player.id,
    playerMatchKey(player.name, player.phone)
  ]));
  const keysToIds = new Map();
  players.forEach(player => {
    const key = playerMatchKey(player.name, player.phone);
    if (key && !keysToIds.has(key)) keysToIds.set(key, player.id);
  });
  const sessionsByPlayer = new Map(players.map(player => [player.id, []]));

  sessions.forEach(session => {
    const playerId = session.playerId && keysById.has(session.playerId)
      ? session.playerId
      : keysToIds.get(playerMatchKey(session.playerName, session.playerPhone));
    if (playerId) sessionsByPlayer.get(playerId).push(session);
  });

  return players.map(player => {
    const history = (sessionsByPlayer.get(player.id) || [])
      .slice()
      .sort((a, b) => new Date(b.endTime || b.startTime || 0) - new Date(a.endTime || a.startTime || 0))
      .map(session => ({
        ...session,
        paidAmount: getPaidAmount(session),
        outstandingAmount: getOutstandingAmount(session),
        activityDate: session.businessDate || session.endTime || session.startTime || ''
      }));
    return {
      ...player,
      history,
      totalPaid: history.reduce((total, session) => total + session.paidAmount, 0),
      totalOutstanding: history.reduce((total, session) => total + session.outstandingAmount, 0)
    };
  }).sort((a, b) => b.totalOutstanding - a.totalOutstanding || a.name.localeCompare(b.name));
}
