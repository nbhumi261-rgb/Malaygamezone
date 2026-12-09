function invalidInvoice(message) {
  const error = new Error(message);
  error.name = 'InvoiceValidationError';
  return error;
}

function parseTimestamp(value, fieldName) {
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(new Date(value).getTime())) {
    throw invalidInvoice(`A valid session ${fieldName} is required to create an invoice.`);
  }
  return new Date(value);
}

function validAmount(value, fieldName) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw invalidInvoice(`A valid non-negative ${fieldName} is required to create an invoice.`);
  }
  return Number(amount.toFixed(2));
}

export function createInvoiceSnapshot({ session, player, stationName, endTime, invoiceNumber, issuedAt }) {
  const start = parseTimestamp(session.startTime, 'start time');
  const end = parseTimestamp(endTime, 'end time');
  if (end < start) throw invalidInvoice('Session end time cannot be earlier than its start time.');

  const total = validAmount(session.totalCost, 'session total');
  const cafeteriaTotal = session.cafeteriaCost === null || session.cafeteriaCost === undefined
    ? null
    : validAmount(session.cafeteriaCost, 'cafeteria total');
  if (cafeteriaTotal !== null && cafeteriaTotal > total) {
    throw invalidInvoice('Recorded cafeteria charges exceed the session total.');
  }

  const charges = [];
  if (cafeteriaTotal === null) {
    charges.push({
      description: session.itemsSummary
        ? `Session and recorded items (${session.itemsSummary})`
        : `Session charges${session.activityName ? ` - ${session.activityName}` : ''}`,
      amount: total
    });
  } else {
    const activityTotal = Number((total - cafeteriaTotal).toFixed(2));
    if (activityTotal > 0 || !session.itemsSummary) {
      charges.push({
        description: session.activityLog
          ? `Games and activities - ${session.activityLog}, ${session.activityName || session.activityId}`
          : `Session charges${session.activityName ? ` - ${session.activityName}` : ''}`,
        amount: activityTotal
      });
    }
    if (cafeteriaTotal > 0) {
      charges.push({
        description: session.itemsSummary ? `Cafeteria items - ${session.itemsSummary}` : 'Cafeteria items',
        amount: cafeteriaTotal
      });
    }
  }
  if (!charges.length) charges.push({ description: 'Session charges', amount: 0 });

  const paymentMethod = session.paymentMethod || 'cash';
  const balanceDue = paymentMethod === 'unpaid'
    ? total
    : Math.min(total, validAmount(session.unpaidAmount || 0, 'outstanding amount'));
  const paidAmount = Number((total - balanceDue).toFixed(2));

  return {
    invoiceNumber,
    invoiceDate: issuedAt,
    business: { name: 'GameZone' },
    player: {
      id: session.playerId || null,
      name: player?.name || session.playerName || 'Guest',
      phone: player?.phone || session.playerPhone || '',
      email: player?.email || ''
    },
    session: {
      id: session.id,
      stationId: session.stationId,
      stationName: stationName || session.stationId || '',
      activityName: session.activityName || '',
      activityLog: session.activityLog || '',
      startTime: session.startTime,
      endTime,
      durationMinutes: Number(((end.getTime() - start.getTime()) / 60000).toFixed(2)),
      itemsSummary: session.itemsSummary || ''
    },
    charges,
    subtotal: total,
    discount: 0,
    tax: 0,
    total,
    paidAmount,
    balanceDue,
    paymentMethod,
    paymentStatus: balanceDue === 0 ? 'paid' : paidAmount > 0 ? 'partially paid' : 'unpaid'
  };
}
