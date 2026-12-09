class SessionChargeValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SessionChargeValidationError';
        this.statusCode = 400;
    }
}

function parseCharge(value, fieldName) {
    if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) {
        throw new SessionChargeValidationError(`${fieldName} must be a valid non-negative amount.`);
    }
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
        throw new SessionChargeValidationError(`${fieldName} must be a valid non-negative amount.`);
    }
    return Number(amount.toFixed(2));
}

function calculateSessionChargeUpdate(session, { gameFee, cafeBill }) {
    const oldTotal = Number(session.totalCost);
    if (!Number.isFinite(oldTotal) || oldTotal < 0) {
        throw new SessionChargeValidationError('The recorded session total is invalid.');
    }

    const gameAmount = parseCharge(gameFee, 'Game fee');
    const cafeAmount = parseCharge(cafeBill, 'Cafe bill');
    const totalCost = Number((gameAmount + cafeAmount).toFixed(2));
    const oldOutstanding = session.paymentMethod === 'unpaid'
        ? oldTotal
        : Math.min(oldTotal, parseCharge(session.unpaidAmount || 0, 'Outstanding amount'));
    const paidAmount = Number((oldTotal - oldOutstanding).toFixed(2));
    const unpaidAmount = Number(Math.max(0, totalCost - paidAmount).toFixed(2));
    const paymentStatus = unpaidAmount === 0
        ? 'paid'
        : paidAmount > 0 ? 'partially paid' : 'unpaid';
    const charges = [
        { description: `Game fee${session.activityName ? ` - ${session.activityName}` : ''}`, amount: gameAmount }
    ];
    if (cafeAmount > 0) {
        charges.push({
            description: session.itemsSummary ? `Cafe bill - ${session.itemsSummary}` : 'Cafe bill',
            amount: cafeAmount
        });
    }

    return { totalCost, cafeAmount, unpaidAmount, paidAmount, paymentStatus, charges };
}

module.exports = { calculateSessionChargeUpdate, SessionChargeValidationError };
