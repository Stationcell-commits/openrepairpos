// 80mm receipt tests: render the receipt builders from public/app.js with
// sample data and check the totals. No server needed: run with `npm test`.
// The builders are pure (only esc/money/dt/d), so they are extracted from
// the real app.js and evaluated here; a missing or broken builder fails.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// Extract the block starting at the '{' of `function name(`: scan with
// string/comment/template-literal awareness (the builders contain nested
// template literals with ${} interpolation).
function extractFunction(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = src.indexOf('{', start);
  let i = open + 1;
  let depth = 1;
  // Context stack: 'code', "'", '"', '`', '//', '/*', or { interp: depth }
  // where depth is the brace depth just after the '${' that opened it.
  // A '}' pops an interpolation only when it closes that '${', not when
  // it closes an object literal inside it (e.g. `t.custom || {}`).
  const ctx = ['code'];
  const top = () => ctx[ctx.length - 1];
  for (; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    const t = top();
    if (t === '//') { if (c === '\n') ctx.pop(); continue; }
    if (t === '/*') { if (c === '*' && n === '/') { ctx.pop(); i++; } continue; }
    if (t === "'" || t === '"') {
      if (c === '\\') { i++; continue; }
      if (c === t) ctx.pop();
      continue;
    }
    if (t === '`') {
      if (c === '\\') { i++; continue; }
      if (c === '`') { ctx.pop(); continue; }
      if (c === '$' && n === '{') { depth++; ctx.push({ interp: depth }); i++; continue; }
      continue;
    }
    // code or interp
    if (c === '/' && n === '/') { ctx.push('//'); i++; continue; }
    if (c === '/' && n === '*') { ctx.push('/*'); i++; continue; }
    if (c === "'") { ctx.push("'"); continue; }
    if (c === '"') { ctx.push('"'); continue; }
    if (c === '`') { ctx.push('`'); continue; }
    if (c === '{') { depth++; continue; }
    if (c === '}') {
      depth--;
      if (typeof t === 'object' && depth === t.interp - 1) ctx.pop();
      if (depth === 0) return src.slice(start, i + 1);
      continue;
    }
  }
  throw new Error(`could not extract function ${name}`);
}

// The helpers are single-line const statements; take the whole line.
function extractLine(marker) {
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `missing ${marker}`);
  const end = src.indexOf('\n', start);
  return src.slice(start, end === -1 ? undefined : end);
}

// The QR tables are multi-line const arrays; take the balanced [...] block.
function extractConst(name) {
  const start = src.indexOf(`const ${name} = `);
  assert.notEqual(start, -1, `missing const ${name}`);
  const open = src.indexOf('[', start);
  let i = open;
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '[') depth++;
    if (src[i] === ']') { depth--; if (depth === 0) return src.slice(start, i + 2); }
  }
  throw new Error(`could not extract const ${name}`);
}

const S = {
  store_name: 'Stationcell',
  store_address: '4535 rue Wellington, Verdun, Montréal, QC H4G 1W8',
  store_phone: '+1 514-347-1878',
  store_email: '',
  currency: 'CAD',
  tax_rate: 5,
  tax_rate_2: 9.975,
  tax_label: 'TPS',
  tax_label_2: 'TVQ',
  terms: 'Échangeable dans un délai de 7 jours avec reçu et emballage d\u2019origine. Vente ferme et non remboursable. Nous ne sommes pas responsables de la perte de données.',
};

function loadBuilders() {
  const code = [
    'let S = ' + JSON.stringify(S) + ';',
    extractLine('const esc = '),
    extractLine('const money = '),
    extractLine('const dt = '),
    extractLine('const d = '),
    extractLine('const LOGO_SRC = '),
    extractLine('const QR_SRC = '),
    extractConst('QR_VERSIONS_M'),
    extractConst('QR_FORMAT_M'),
    extractFunction('qrGalois'),
    extractLine('const qrMul = '),
    extractFunction('qrGeneratorPoly'),
    extractFunction('qrECC'),
    extractFunction('qrMatrix'),
    extractFunction('qrSVG'),
    extractFunction('taxNumbersLine'),
    extractFunction('invoiceReceiptHTML'),
    extractFunction('ticketReceiptHTML'),
    extractLine('const REVIEW_URL = '),
    extractFunction('invoiceEmailText'),
    extractFunction('invoiceSmsText'),
    extractFunction('smsPhone'),
    extractFunction('invoiceMailto'),
    extractFunction('invoiceSmsLink'),
    'return { esc, money, dt, d, qrMatrix, qrSVG, invoiceReceiptHTML, ticketReceiptHTML, invoiceEmailText, invoiceSmsText, smsPhone, invoiceMailto, invoiceSmsLink };',
  ].join('\n');
  return new Function(code)(); // eslint-disable-line no-new-func
}

const { money, qrMatrix, qrSVG, invoiceReceiptHTML, ticketReceiptHTML, invoiceEmailText, invoiceSmsText, smsPhone, invoiceMailto, invoiceSmsLink } = loadBuilders();

const lines = [
  { description: 'Tempered glass écran — iPhone 18 Pro Max', qty: 1, unit_price: 15, taxable: 1 },
  { description: 'Étui premium', qty: 1, unit_price: 20, taxable: 1 },
];

test('80mm invoice receipt shows the right totals (taxes added)', () => {
  const inv = {
    number: 'INV-1004', status: 'paid', created_at: '2026-12-09 21:50:00',
    customer_name: 'Walk-in', customer_phone: '', customer_email: '',
    ticket_number: '', lines, subtotal: 35, discount: 0,
    tax1: 1.75, tax2: 3.49, tax: 5.24, total: 40.24, paid: 40.24, balance: 0,
    tax_inclusive: 0, payments: [{ method: 'cash', amount: 40.24 }],
  };
  const html = invoiceReceiptHTML(inv, S);
  assert.ok(!html.includes('<table'), 'receipt must not use a wide table');
  assert.ok(html.includes('Tempered glass écran — iPhone 18 Pro Max'), 'model typed at sale time must show');
  assert.ok(html.includes('1 x ' + money(15)), 'line must show qty × price');
  assert.ok(html.includes('<b>Total</b><b>' + money(40.24) + '</b>'), 'total must be 40,24');
  assert.ok(html.includes(money(1.75)), 'TPS 1,75 must show');
  assert.ok(html.includes(money(3.49)), 'TVQ 3,49 must show');
  assert.ok(html.includes('TPS (5 %)'));
  assert.ok(html.includes('data:image/png;base64,'), 'receipt must embed the shop logo so it prints without loading a file');
  assert.ok(html.includes('class="r-logo"'), 'logo must carry the receipt logo class');
  assert.ok(html.includes('VENTE • RÉPARATION • ÉCHANGE • ACCESSOIRES'), 'receipt must show the shop tagline under the logo');
  assert.ok(html.includes('class="r-stars"'), 'receipt must show the review stars');
  assert.ok(html.includes('class="r-qr"'), 'receipt must show the Google review QR code');
  assert.ok(html.includes('Scannez pour laisser un avis'), 'receipt must invite customers to scan the review QR code');
  assert.ok(html.includes('font-size:21px'), 'invoice title must be big');
  assert.ok(html.includes('font-size:20px'), 'total must be big');
});

test('80mm invoice receipt with taxes included extracts them', () => {
  const inv = {
    number: 'INV-1005', status: 'paid', created_at: '2026-12-09 21:50:00',
    customer_name: 'Walk-in', customer_phone: '', customer_email: '',
    ticket_number: '', lines, subtotal: 35, discount: 0,
    tax1: 1.52, tax2: 3.04, tax: 4.56, total: 35, paid: 35, balance: 0,
    tax_inclusive: 1, payments: [{ method: 'card', amount: 35 }],
  };
  const html = invoiceReceiptHTML(inv, S);
  assert.ok(html.includes('<b>Total</b><b>' + money(35) + '</b>'), 'total must be exactly the sum of the prices');
  assert.ok(html.includes('incluse'), 'taxes must be shown as included');
  assert.ok(!html.includes(money(40.24)), 'must not show the taxes-added total');
});

test('80mm ticket receipt shows the device and the estimate', () => {
  const t = {
    number: 'T-1001', created_at: '2026-12-09 21:50:00',
    customer_name: 'Ana', customer_phone: '514-555-0100',
    brand: 'Apple', model: 'iPhone 18 Pro Max', serial: 'ABC123',
    device_type: 'Phone', issue: 'Écran cassé', estimate: 120,
    due_date: '2026-12-10', deposit_total: 50, custom: {},
  };
  const html = ticketReceiptHTML(t, S, 'https://example.com/track/abc');
  assert.ok(!html.includes('<table'), 'receipt must not use a wide table');
  assert.ok(html.includes('T-1001'));
  assert.ok(html.includes('iPhone 18 Pro Max'));
  assert.ok(html.includes('Écran cassé'));
  assert.ok(html.includes(money(120)), 'estimate must show');
  assert.ok(html.includes(money(50)), 'deposit must show');
  assert.ok(html.includes('Suivez votre réparation'), 'ticket receipt must point customers to tracking, not to a review');
  assert.ok(html.includes('font-size:21px'), 'ticket title must be big');
  assert.ok(!html.includes('https://example.com/track/abc'), 'ticket receipt must not print the tracking URL as text, only the QR code');
  assert.ok(html.includes('<svg class="r-qr"'), 'ticket receipt must show the tracking QR code');
  assert.ok(html.includes('Scannez pour suivre votre réparation'), 'ticket receipt must invite customers to scan the tracking QR code');
  assert.ok(!html.includes('Laissez-nous un avis'), 'ticket receipt must not show the review QR code anymore');
  assert.ok(!html.includes('QR code avis Google'), 'ticket receipt must not embed the review QR image');
});

test('80mm receipt print CSS is large and airy', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.css'), 'utf8');
  const receipt = css.match(/#print-area\.receipt \{[^}]*\}/)[0];
  assert.ok(receipt.includes('font-size: 16px'), 'receipt body must be 16px');
  assert.ok(receipt.includes('line-height: 1.5'), 'receipt lines must be airy');
  assert.ok(css.includes('.r-sep { border-top: 1px dashed #000; margin: 10px 0;'), 'sections must be spread out');
  assert.ok(css.includes('.r-terms { font-size: 14px'), 'terms must be readable');
  assert.ok(css.includes('.r-tagline { text-align: center; font-size: 14px'), 'tagline must be readable');
  assert.ok(css.includes('.r-stars { text-align: center; font-size: 22px'), 'stars must be big');
  assert.ok(css.includes('.r-qr { width: 32mm'), 'QR must be 32mm');
});

// The matrices below were generated by the encoder in public/app.js and
// verified to decode back to the exact input (jsQR) with a valid
// Reed-Solomon codeword, so they lock the encoder: any regression in the
// data encoding, the error correction, the placement or the mask changes
// at least one module here.
const QR_HI = [
  '111111100110001111111', '100000101010001000001', '101110100010101011101',
  '101110100101101011101', '101110101001101011101', '100000100001001000001',
  '111111101010101111111', '000000000010000000000', '101010100000100010010',
  '010010011001010101111', '010111111101011101111', '000001011111110111010',
  '111100101101011100100', '000000001110001000110', '111111100100100010011',
  '100000100110001000111', '101110101010101010101', '101110100111010101010',
  '101110101011011101101', '100000100111110111010', '111111101001011101111',
];
const QR_TRACK = [
  '1111111000010111110001000010001111111', '1000001000101000010011011001001000001',
  '1011101010100001001001110010101011101', '1011101010110110010000111111001011101',
  '1011101011100110110101110000101011101', '1000001011101111010001001001001000001',
  '1111111010101010101010101010101111111', '0000000011111001011011100011000000000',
  '1011111000000010100101000101001111100', '1000100010100111001011101110100000010',
  '0001111010110101110101100001110111111', '0010100001000111000111001011110011001',
  '0110101111110001010100100111111011111', '1101100100011100001110010010110100010',
  '0110111101110111101000100101110111011', '1101000101001010000010011001110110011',
  '1000101000111101001111101101011010111', '0011010110000011110000000010100100110',
  '0010101010101000010011011101001110111', '1100010011000010100001110001101000001',
  '0011101101111110110000110111011010100', '0100010010010000110111010010100001000',
  '1011001010011111010011001101001111011', '0001010000011010011011110010011110001',
  '0111111000100111100001011101011010111', '1111000001011011001010101010100100000',
  '1011111001001101111100101001111101011', '1011100101011001001111110000011000001',
  '1000011111111101110100101111111110101', '0000000011001100101110011000100011000',
  '1111111001010011101010100010101010111', '1000001011111011100100011000100011000',
  '1011101010010111001011100101111110110', '1011101011111011110000011111111011001',
  '1011101011000010011010100110100001111', '1000001000110010100001000011101010001',
  '1111111011010000010000100110000011111',
];

test('tracking QR code matches the verified matrix', () => {
  const hi = qrMatrix('Hi');
  assert.equal(hi.size, 21, 'Hi fits in version 1');
  assert.deepEqual(hi.modules.map((row) => row.join('')), QR_HI);
  const track = qrMatrix('https://openrepairpos.stationcell.workers.dev/track/abcdef123456');
  assert.equal(track.size, 37, 'a tracking link fits in version 5');
  assert.deepEqual(track.modules.map((row) => row.join('')), QR_TRACK);
  assert.equal(qrMatrix('a'.repeat(107)), null, 'a text too long for version 6 has no QR code');
  const svg = qrSVG('Hi');
  assert.ok(svg.startsWith('<svg class="r-qr" viewBox="0 0 29 29"'), 'QR SVG must carry the receipt QR class and a quiet zone');
  assert.ok(svg.includes('<rect'), 'QR SVG must draw dark modules');
  assert.equal(qrSVG('a'.repeat(107)), '', 'no QR SVG when the text is too long');
});

test('price list quick pick matches only the typed device', () => {
  const priceMatchesDevice = new Function(`${extractFunction('priceMatchesDevice')}\nreturn priceMatchesDevice;`)();
  const rows = [
    { brand: 'Apple', model: 'iPhone 13', repair: 'Écran' },
    { brand: 'Apple', model: 'iPhone 13 Pro Max', repair: 'Batterie' },
    { brand: 'Apple', model: 'iPhone 17', repair: 'Écran' },
    { brand: 'Samsung', model: 'Galaxy S24 Ultra', repair: 'Écran' },
    { brand: 'Apple', model: 'Apple Watch Série 8', repair: 'Écran' },
  ];
  const match = (q) => rows.filter((p) => priceMatchesDevice(p, q)).map((p) => p.model);
  assert.deepEqual(match('iPhone 13'), ['iPhone 13', 'iPhone 13 Pro Max']);
  assert.deepEqual(match('Galaxy S24'), ['Galaxy S24 Ultra']);
  assert.deepEqual(match('Apple iPhone 13'), ['iPhone 13', 'iPhone 13 Pro Max']);
  assert.deepEqual(match(''), rows.map((p) => p.model), 'empty query shows the full list');
  assert.deepEqual(match('iPhone 13'), match('iphone 13'), 'matching ignores case');
  assert.ok(priceMatchesDevice(rows[4], 'serie 8'), 'accents must not block a match');
  assert.ok(!priceMatchesDevice(rows[2], 'iPhone 13'), 'iPhone 17 must not match iPhone 13');
  assert.ok(!priceMatchesDevice(rows[3], 'iPhone 13'), 'a Samsung must not match iPhone 13');
});

test('appointment rows badge website and AI bookings', () => {
  const apptSourcePill = new Function(`${extractFunction('apptSourcePill')}\nreturn apptSourcePill;`)();
  assert.ok(apptSourcePill('web').includes('Site web'), 'website bookings must carry a Site web badge');
  assert.ok(apptSourcePill('ai').includes('AI'), 'AI bookings keep their AI badge');
  assert.equal(apptSourcePill('staff'), '', 'hand-entered bookings have no badge');
  assert.equal(apptSourcePill(undefined), '', 'a missing source has no badge');
  assert.ok(src.includes('apptSourcePill(a.source)'), 'the planner must use the badge helper');
});

test('lifetime warranty displays as lifetime, not a day count', () => {
  const warrantyLabel = new Function(`${extractFunction('warrantyLabel')}\nreturn warrantyLabel;`)();
  assert.equal(warrantyLabel(36500), 'lifetime', '36500 days is the lifetime sentinel');
  assert.equal(warrantyLabel(90), '90 days', 'ordinary warranties keep their day count');
  assert.ok(src.includes('warrantyLabel(t.warranty_days)'), 'the ticket page must use the label helper');
  assert.ok(src.includes('warrantyLabel(i.warranty_days)'), 'the invoice page must use the label helper');
});

test('POS has a manual item entry for products not in inventory yet', () => {
  assert.ok(src.includes('id="mdesc"'), 'POS must have a manual description field');
  assert.ok(src.includes('id="mprice"'), 'POS must have a manual price field');
  assert.ok(src.includes('id="madd"'), 'POS must have a manual add button');
  assert.ok(src.includes('cart.push({ description, qty: 1, unit_price: price, taxable: 1 })'), 'a manual line must enter the cart with a description and price and no inventory item');
  assert.ok(src.includes('add a manual item'), 'the empty cart hint must mention the manual item');
});

test('reports period shortcuts compute the right ranges in the shop time zone', () => {
  const reportRange = new Function(`${extractFunction('reportRange')}\nreturn reportRange;`)();
  const tzToday = new Function(`${extractFunction('tzToday')}\nreturn tzToday;`)();
  // Reference day: Thursday 2026-12-10.
  const ref = '2026-12-10';
  assert.deepEqual(reportRange(ref, 'today'), { from: '2026-12-10', to: '2026-12-10' }, 'Today is just today');
  assert.deepEqual(reportRange(ref, 'yesterday'), { from: '2026-12-09', to: '2026-12-09' }, 'Yesterday is just yesterday');
  assert.deepEqual(reportRange(ref, 'last7'), { from: '2026-12-04', to: '2026-12-10' }, 'Last 7 days covers 7 days ending today');
  assert.deepEqual(reportRange(ref, 'month'), { from: '2026-12-01', to: '2026-12-10' }, 'This month starts on the 1st');
  assert.deepEqual(reportRange(ref, 'last30'), { from: '2026-11-11', to: '2026-12-10' }, '30 days is the server default range');
  // Month start: This month is just today, Yesterday crosses into November.
  assert.deepEqual(reportRange('2026-12-01', 'month'), { from: '2026-12-01', to: '2026-12-01' }, 'This month on the 1st is just the 1st');
  assert.deepEqual(reportRange('2026-12-01', 'yesterday'), { from: '2026-11-30', to: '2026-11-30' }, 'Yesterday on the 1st is the last day of the previous month');
  assert.deepEqual(reportRange('2026-12-01', 'last7'), { from: '2026-11-25', to: '2026-12-01' }, 'Last 7 days on the 1st crosses the month');
  // Year boundary.
  assert.deepEqual(reportRange('2027-01-01', 'yesterday'), { from: '2026-12-31', to: '2026-12-31' }, 'Yesterday on New Year\'s Day is December 31');
  assert.deepEqual(reportRange('2026-03-01', 'yesterday'), { from: '2026-02-28', to: '2026-02-28' }, '2026 is not a leap year, so March 1 follows February 28');
  // "Today" in the shop's time zone, not the browser's: 03:00 UTC is still
  // the previous evening in Toronto (UTC-5 in December).
  assert.equal(tzToday(new Date('2026-12-10T03:00:00Z'), 'America/Toronto'), '2026-12-09', 'early UTC hours are still yesterday in Toronto');
  assert.equal(tzToday(new Date('2026-12-10T12:00:00Z'), 'America/Toronto'), '2026-12-10', 'midday UTC is today in Toronto');
  // The Reports page must render the five shortcuts, mark the active one and
  // navigate with the computed range, exactly like Apply.
  assert.ok(src.includes('id="rr"'), 'the Reports page must have a shortcut row');
  assert.ok(src.includes("[['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['last30', '30 days']]"), 'the Reports page must define the five shortcuts');
  assert.ok(src.includes("reportRange(todayStr, b.dataset.range)"), 'shortcuts must use the range helper');
  assert.ok(src.includes("location.hash = '#/reports?from=' + range.from + '&to=' + range.to"), 'a shortcut must navigate like Apply');
  assert.ok(src.includes("b.classList.add('on')"), 'the shortcut matching the shown range must be marked active');
  assert.ok(src.includes('tzToday(new Date(), S.timezone)'), 'today must come from the shop time zone');
});

test('invoice can be sent by email and text from the invoice page', () => {
  const inv = {
    number: 'INV-1010', status: 'partial', created_at: '2026-12-14 14:30:00',
    customer_name: 'Marie Tremblay', customer_phone: '(514) 555-1234', customer_email: 'marie@example.com',
    ticket_number: 'T-1005', warranty_days: 36500,
    lines: [{ description: 'Écran premium — iPhone 13', qty: 1, unit_price: 149.99, taxable: 1 }],
    subtotal: 149.99, discount: 0, tax1: 7.5, tax2: 14.96, tax: 22.46,
    total: 172.45, paid: 100, balance: 72.45, tax_inclusive: 0,
    payments: [{ method: 'cash', amount: 100 }],
  };
  const { subject, body } = invoiceEmailText(inv, S);
  assert.equal(subject, 'Stationcell — Facture INV-1010');
  // French first, then English, with lines, both taxes and the balance.
  assert.ok(body.indexOf('Merci de votre visite') < body.indexOf('Thank you for visiting'), 'French block comes first');
  assert.ok(body.includes('- Écran premium — iPhone 13 : 1 x ' + money(149.99)), 'line with description and amount');
  assert.ok(body.includes('Sous-total : ' + money(149.99)), 'subtotal');
  assert.ok(body.includes('TPS : ' + money(7.5)) && body.includes('TVQ : ' + money(14.96)), 'TPS and TVQ');
  assert.ok(body.includes('Total : ' + money(172.45)) && body.includes('Payé : ' + money(100)), 'total and paid');
  assert.ok(body.includes('Solde : ' + money(72.45)) && body.includes('Balance : ' + money(72.45)), 'balance in both languages');
  assert.ok(body.includes('Garantie : à vie') && body.includes('Warranty: lifetime'), 'lifetime warranty');
  assert.ok(body.includes('4535 rue Wellington') && body.includes('+1 514-347-1878'), 'shop address and phone');
  assert.ok(body.includes('https://g.page/r/CduAfbGO0hauEBM/review'), 'Google review link');
  // mailto: addressed to the customer, subject/body fully encoded.
  const mailto = invoiceMailto(inv, S);
  assert.ok(mailto.startsWith('mailto:marie@example.com?subject='), 'mailto goes to the customer on file');
  assert.ok(!/[\s]/.test(mailto), 'mailto must not contain raw spaces or newlines');
  assert.equal(decodeURIComponent(mailto.split('&body=')[1]), body, 'encoded body round-trips');
  // SMS: short, bilingual, phone normalized to +1.
  assert.equal(smsPhone('(514) 555-1234'), '+15145551234');
  assert.equal(smsPhone('1-514-555-1234'), '+15145551234');
  assert.equal(smsPhone('+33 6 12 34 56 78'), '+33612345678');
  assert.equal(smsPhone(''), '');
  const sms = invoiceSmsText(inv, S);
  assert.ok(sms.includes('INV-1010') && sms.includes(money(172.45)) && sms.includes(money(72.45)), 'SMS has number, total, balance');
  assert.ok(sms.includes('https://g.page/r/CduAfbGO0hauEBM/review'), 'SMS has the review link');
  assert.ok(sms.length <= 320, 'SMS stays short');
  assert.ok(invoiceSmsLink(inv, S).startsWith('sms:+15145551234?&body='), 'sms link to the normalized number');
  // Walk-in with no contact on file: buttons still work, recipient empty.
  const walkIn = { ...inv, customer_email: '', customer_phone: '', balance: 0, paid: 172.45, warranty_days: null };
  assert.ok(invoiceMailto(walkIn, S).startsWith('mailto:?subject='), 'empty email recipient is allowed');
  assert.ok(invoiceSmsLink(walkIn, S).startsWith('sms:?&body='), 'empty SMS recipient is allowed');
  assert.ok(!invoiceSmsText(walkIn, S).includes('Solde'), 'no balance line when paid in full');
  assert.ok(!invoiceEmailText(walkIn, S).body.includes('Garantie'), 'no warranty line without a ticket warranty');
  // The invoice page renders both buttons, hrefs escaped, no inline handlers.
  assert.ok(src.includes('Envoyer par courriel') && src.includes('Envoyer par SMS'), 'invoice page has both send buttons');
  assert.ok(src.includes('href="${esc(invoiceMailto(i, S))}"') && src.includes('href="${esc(invoiceSmsLink(i, S))}"'), 'button hrefs are escaped');
});
