function plainText(value) {
  return String(value ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[^\x20-\x7E]/g, '?');
}

function wrapLine(text, maxLength = 82) {
  const words = plainText(text).split(/\s+/);
  const lines = [];
  let line = '';
  words.forEach(word => {
    if (line && `${line} ${word}`.length > maxLength) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  });
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function invoiceLines(invoice) {
  const lines = [
    { text: invoice.business?.name || 'GameZone', size: 20 },
    { text: invoice.documentTitle || 'INVOICE', size: 16 },
    { text: `Invoice: ${invoice.invoiceNumber}`, size: 11 },
    { text: `Date: ${invoice.invoiceDate || 'Not recorded'}`, size: 10 },
    { text: `Player: ${invoice.player?.name || 'Guest'}`, size: 11 },
    ...(invoice.player?.phone ? [{ text: `Phone: ${invoice.player.phone}`, size: 10 }] : []),
    ...(invoice.player?.email ? [{ text: `Email: ${invoice.player.email}`, size: 10 }] : []),
    { text: `Session: ${invoice.session?.activityName || 'Game session'} - ${invoice.session?.stationName || 'Station'}`, size: 11 },
    { text: `Start: ${invoice.session?.startTime || 'Not recorded'}`, size: 10 },
    { text: `End: ${invoice.session?.endTime || 'Not recorded'}`, size: 10 },
    { text: `Duration: ${invoice.session?.durationMinutes ?? 0} minutes`, size: 10 },
    { text: '', size: 10 },
    { text: 'ITEMIZED CHARGES', size: 12 },
    ...((invoice.charges || []).flatMap(charge => wrapLine(`${charge.description}  INR ${Number(charge.amount || 0).toFixed(2)}`)
      .map(text => ({ text, size: 10 })))),
    { text: `Subtotal: INR ${Number(invoice.subtotal || 0).toFixed(2)}`, size: 10 },
    { text: `Discount: INR ${Number(invoice.discount || 0).toFixed(2)}`, size: 10 },
    { text: `Tax: INR ${Number(invoice.tax || 0).toFixed(2)}`, size: 10 },
    { text: `TOTAL: INR ${Number(invoice.total || 0).toFixed(2)}`, size: 14 },
    { text: `Paid: INR ${Number(invoice.paidAmount || 0).toFixed(2)}`, size: 10 },
    { text: `Balance due: INR ${Number(invoice.balanceDue || 0).toFixed(2)}`, size: 10 },
    { text: `Payment status: ${invoice.paymentStatus || 'unknown'} (${invoice.paymentMethod || 'cash'})`, size: 10 }
  ];
  return lines.flatMap(line => wrapLine(line.text).map(text => ({ ...line, text })));
}

function pdfEscape(value) {
  return plainText(value).replace(/([\\()])/g, '\\$1');
}

export function createInvoicePdf(invoice) {
  const lines = invoiceLines(invoice);
  const linesPerPage = 48;
  const pages = [];
  for (let index = 0; index < lines.length; index += linesPerPage) {
    pages.push(lines.slice(index, index + linesPerPage));
  }

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];

  pages.forEach((pageLines, pageIndex) => {
    const pageObjectId = 4 + pageIndex * 2;
    const contentObjectId = pageObjectId + 1;
    const pageContent = pageLines.map((line, index) => {
      const y = 790 - index * 15;
      return `BT /F1 ${line.size} Tf 50 ${y} Td (${pdfEscape(line.text)}) Tj ET`;
    }).join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectId} 0 R >>`,
      `<< /Length ${pageContent.length} >>\nstream\n${pageContent}\nendstream`
    );
  });

  let document = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(document.length);
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = document.length;
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => {
    document += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(document);
}
