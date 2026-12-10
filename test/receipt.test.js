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
    extractFunction('invoiceReceiptHTML'),
    extractFunction('ticketReceiptHTML'),
    'return { esc, money, dt, d, invoiceReceiptHTML, ticketReceiptHTML };',
  ].join('\n');
  return new Function(code)(); // eslint-disable-line no-new-func
}

const { money, invoiceReceiptHTML, ticketReceiptHTML } = loadBuilders();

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
