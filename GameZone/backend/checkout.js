const { calculateInvoice, InvoiceValidationError } = require('./invoiceUtils');
const { finishCurrentGame, getGameBreakdown } = require('./gameBreakdown');

class CheckoutError extends Error {
    constructor(message, statusCode) {
        super(message);
        this.name = 'CheckoutError';
        this.statusCode = statusCode;
    }
}

async function completeCheckout({
    stationId,
    sessionId,
    paymentMethod = 'cash',
    unpaidAmount = 0
}, { withTransaction }, {
    generateUUID,
    getLocalISOString
}) {
    if (!stationId || !['cash', 'gpay', 'unpaid'].includes(paymentMethod)) {
        throw new CheckoutError('A station and valid payment method are required.', 400);
    }
    const outstanding = Number(unpaidAmount);
    if (!Number.isFinite(outstanding) || outstanding < 0) {
        throw new CheckoutError('Outstanding amount must be a valid non-negative amount.', 400);
    }

    return withTransaction(async ({ get, run }) => {
        if (sessionId) {
            const existingInvoice = await get('SELECT * FROM invoices WHERE sessionId = ?', [sessionId]);
            if (existingInvoice) {
                return {
                    success: true,
                    alreadyCompleted: true,
                    invoice: { ...existingInvoice, ...JSON.parse(existingInvoice.snapshot) }
                };
            }
        }

        const session = await get(
            `SELECT s.*, a.name AS activityName, st.name AS stationName
             FROM sessions s
             LEFT JOIN activities a ON s.activityId = a.id
             LEFT JOIN stations st ON s.stationId = st.id
             WHERE s.stationId = ? AND s.status IN ('active', 'paused')
             ${sessionId ? 'AND s.id = ?' : ''}
             ORDER BY s.startTime DESC LIMIT 1`,
            sessionId ? [stationId, sessionId] : [stationId]
        );
        if (!session) {
            throw new CheckoutError('No matching active session is available to check out.', 409);
        }

        const issuedAt = getLocalISOString();
        const endTime = session.status === 'paused' ? session.endTime : issuedAt;
        const player = session.playerId
            ? await get('SELECT id, name, phone, email FROM players WHERE id = ?', [session.playerId])
            : null;
        const total = Number(session.totalCost);
        const sessionOutstanding = paymentMethod === 'unpaid' ? total : outstanding;
        if (!Number.isFinite(total) || sessionOutstanding > total) {
            throw new InvoiceValidationError('Outstanding amount cannot exceed the recorded session total.');
        }

        session.paymentMethod = paymentMethod;
        session.unpaidAmount = sessionOutstanding;
        const invoiceId = generateUUID();
        const invoiceNumber = `GZ-${issuedAt.slice(0, 10).replace(/-/g, '')}-${invoiceId.slice(0, 8).toUpperCase()}`;
        const invoice = calculateInvoice({
            session,
            player,
            stationName: session.stationName,
            endTime,
            invoiceNumber,
            issuedAt
        });
        const durationInMinutes = invoice.session.durationMinutes;
        const gameBreakdown = finishCurrentGame(
            getGameBreakdown(session, session.activityName || session.activityId),
            durationInMinutes
        );
        session.gameBreakdown = JSON.stringify(gameBreakdown);
        invoice.session.games = gameBreakdown;

        const updateResult = await run(
            "UPDATE sessions SET endTime = ?, durationMinutes = ?, status = 'completed', paymentMethod = ?, unpaidAmount = ?, gameBreakdown = ? WHERE id = ? AND status IN ('active', 'paused')",
            [endTime, durationInMinutes, paymentMethod, sessionOutstanding, session.gameBreakdown, session.id]
        );
        if (!updateResult.changes) {
            throw new CheckoutError('Session was already checked out. Reload the station before trying again.', 409);
        }
        await run(
            'INSERT INTO invoices (id, invoiceNumber, sessionId, playerId, invoiceDate, total, paymentStatus, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [invoiceId, invoiceNumber, session.id, session.playerId || null, issuedAt, invoice.total, invoice.paymentStatus, JSON.stringify(invoice)]
        );
        await run('UPDATE stations SET isOccupied = 0 WHERE id = ?', [stationId]);
        return { success: true, totalCost: invoice.total, durationInMinutes, invoice };
    });
}

module.exports = { completeCheckout, CheckoutError };
