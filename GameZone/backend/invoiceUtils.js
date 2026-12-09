class InvoiceValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'InvoiceValidationError';
        this.statusCode = 400;
    }
}

function parseTimestamp(value, fieldName) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new InvoiceValidationError(`A valid session ${fieldName} is required to create an invoice.`);
    }
    const timestamp = new Date(value);
    if (!Number.isFinite(timestamp.getTime())) {
        throw new InvoiceValidationError(`A valid session ${fieldName} is required to create an invoice.`);
    }
    return timestamp;
}

function validAmount(value, fieldName) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
        throw new InvoiceValidationError(`A valid non-negative ${fieldName} is required to create an invoice.`);
    }
    return Number(amount.toFixed(2));
}

function calculateInvoice({ session, player, stationName, endTime, invoiceNumber, issuedAt }) {
    const start = parseTimestamp(session.startTime, 'start time');
    const end = parseTimestamp(endTime, 'end time');
    if (end < start) {
        throw new InvoiceValidationError('Session end time cannot be earlier than its start time.');
    }

    const total = validAmount(session.totalCost, 'session total');
    const hasCafeteriaTotal = session.cafeteriaCost !== null && session.cafeteriaCost !== undefined;
    const cafeteriaTotal = hasCafeteriaTotal
        ? validAmount(session.cafeteriaCost, 'cafeteria total')
        : null;
    if (cafeteriaTotal !== null && cafeteriaTotal > total) {
        throw new InvoiceValidationError('Recorded cafeteria charges exceed the session total.');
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
                description: session.itemsSummary
                    ? `Cafeteria items - ${session.itemsSummary}`
                    : 'Cafeteria items',
                amount: cafeteriaTotal
            });
        }
    }
    if (!charges.length) {
        charges.push({ description: 'Session charges', amount: 0 });
    }

    const paymentMethod = session.paymentMethod || 'cash';
    const recordedOutstanding = paymentMethod === 'unpaid'
        ? total
        : Math.min(total, validAmount(session.unpaidAmount || 0, 'outstanding amount'));
    const paidAmount = Number((total - recordedOutstanding).toFixed(2));
    const paymentStatus = recordedOutstanding === 0
        ? 'paid'
        : paidAmount > 0 ? 'partially paid' : 'unpaid';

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
        balanceDue: recordedOutstanding,
        paymentMethod,
        paymentStatus
    };
}

module.exports = { calculateInvoice, InvoiceValidationError };
