import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvoicePdf } from '../src/invoicePdf.js';

test('generates a readable PDF containing invoice and payment details', () => {
  const invoice = {
    business: { name: 'GameZone' },
    invoiceNumber: 'GZ-20260301-ABC123',
    invoiceDate: '2026-03-01',
    player: { name: 'Alex Player', phone: '555-0100' },
    session: {
      activityName: 'Pool',
      stationName: 'Table 1',
      startTime: '2026-03-01T10:00:00',
      endTime: '2026-03-01T10:30:00',
      durationMinutes: 30
    },
    charges: [{ description: 'Session charges - Pool', amount: 60 }],
    subtotal: 60,
    discount: 0,
    tax: 0,
    total: 60,
    paidAmount: 60,
    balanceDue: 0,
    paymentStatus: 'paid',
    paymentMethod: 'cash'
  };
  const pdf = createInvoicePdf(invoice);
  const document = new TextDecoder().decode(pdf);

  assert.ok(document.startsWith('%PDF-1.4'));
  assert.match(document, /GZ-20260301-ABC123/);
  assert.match(document, /Alex Player/);
  assert.match(document, /Balance due/);
  assert.match(document, /%%EOF$/);
});

test('wraps long item descriptions across lines and pages', () => {
  const pdf = createInvoicePdf({
    invoiceNumber: 'GZ-LONG',
    charges: [{ description: `${'Cafeteria item '.repeat(350)}`, amount: 100 }],
    total: 100
  });
  const document = new TextDecoder().decode(pdf);
  assert.match(document, /\/Count [2-9]\d*/);
});

test('allows a session bill title for historical session PDFs', () => {
  const document = new TextDecoder().decode(createInvoicePdf({
    documentTitle: 'SESSION BILL',
    invoiceNumber: 'SESSION-session-1',
    total: 0
  }));
  assert.match(document, /SESSION BILL/);
});
