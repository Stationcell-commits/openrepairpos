// End-to-end tests: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Runs against a fresh Node server by default, or against any running instance with TEST_URL
// (e.g. `npx wrangler dev --persist-to /tmp/x` then `TEST_URL=http://localhost:8787 npm test`).
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orp-test-'));
const app = process.env.TEST_URL ? null : require('../server');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

let base; let server; let cookie = '';
const call = async (method, url, body, headers = {}) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, body: await r.json() };
};

test.before(async () => {
  if (!app) { base = process.env.TEST_URL.replace(/\/$/, ''); return; }
  server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server?.close());

test('setup, tickets, inventory, invoices, MCP', async (t) => {
  let r = await call('GET', '/api/status');
  assert.equal(r.body.setup_required, true);
  r = await call('POST', '/api/setup', { name: 'Owner', email: 'o@x.com', password: 'password123', store_name: 'Test Shop' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  cookie = ''; // sign in again to exercise the login path
  r = await call('POST', '/api/login', { email: 'o@x.com', password: 'password123' });
  assert.equal(r.status, 200);
  assert.equal((await call('POST', '/api/setup', { name: 'X', email: 'x@x.com', password: 'password123' })).status, 403);

  const part = (await call('POST', '/api/items', { name: 'iPhone 13 Screen', cost: 50, price: 120, stock: 3, min_stock: 2 })).body;
  assert.equal(part.stock, 3);
  const cust = (await call('POST', '/api/customers', { first_name: 'Ana', phone: '713-555-0100' })).body;
  const tk = (await call('POST', '/api/tickets', { customer_id: cust.id, brand: 'Apple', model: 'iPhone 13', issue: 'cracked' })).body;
  assert.match(tk.number, /^T-\d+/);

  await t.test('attaching a part reserves stock and shows low stock', async () => {
    await call('POST', `/api/tickets/${tk.id}/items`, { item_id: part.id });
    await call('POST', `/api/tickets/${tk.id}/items`, { description: 'Labor', unit_price: 40 });
    const low = (await call('GET', '/api/items?low=1')).body;
    assert.equal(low.length, 1);
    assert.equal(low[0].stock, 2);
  });

  await t.test('status change + public tracking hides internal notes', async () => {
    await call('POST', `/api/tickets/${tk.id}/notes`, { type: 'internal', body: 'secret' });
    await call('POST', `/api/tickets/${tk.id}/notes`, { type: 'diagnostic', body: 'Screen replaced' });
    await call('PUT', `/api/tickets/${tk.id}`, { status: 'Ready for pickup' });
    const pub = (await call('GET', `/api/track/${tk.tracking_code}`, null, { cookie: '' })).body;
    assert.equal(pub.status, 'Ready for pickup');
    assert.deepEqual(pub.updates.map((u) => u.body), ['Screen replaced']);
    assert.ok(!JSON.stringify(pub).includes('secret'));
  });

  await t.test('invoice from ticket does not double-deduct stock; payment marks paid', async () => {
    const inv = (await call('POST', `/api/tickets/${tk.id}/invoice`)).body;
    assert.equal(inv.subtotal, 160);
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, 2);
    const paid = (await call('POST', `/api/invoices/${inv.id}/payments`, { method: 'card', amount: inv.total })).body;
    assert.equal(paid.status, 'paid');
    assert.equal((await call('POST', `/api/tickets/${tk.id}/invoice`)).status, 400);
  });

  await t.test('adding a retail line to an invoice updates totals and stock', async () => {
    // repair 100 $ → 114,98 $ with both taxes
    const inv = (await call('POST', '/api/invoices', { lines: [{ description: 'Repair iPhone 13', unit_price: 100, taxable: 1 }] })).body;
    assert.equal(inv.total, 114.98);
    const glass = (await call('POST', '/api/items', { name: 'Tempered glass écran', price: 15, stock: 20 })).body;
    // a tempered glass taken with the repair: totals recomputed, stock deducted
    const after = (await call('POST', `/api/invoices/${inv.id}/lines`, { item_id: glass.id, qty: 2 })).body;
    assert.equal(after.lines.length, 2);
    assert.equal(after.subtotal, 130);
    assert.equal(after.tax1, 6.5);
    assert.equal(after.tax2, 12.97);
    assert.equal(after.total, 149.47);
    assert.equal((await call('GET', `/api/items/${glass.id}`)).body.stock, 18);
    // a custom line (no inventory item) works too
    const custom = (await call('POST', `/api/invoices/${inv.id}/lines`, { description: 'Cable', unit_price: 10 })).body;
    assert.equal(custom.lines.length, 3);
    assert.equal(custom.subtotal, 140);
    assert.equal(custom.total, 160.96);
    // a paid invoice reopens with a balance when a line is added
    const paid = (await call('POST', `/api/invoices/${inv.id}/payments`, { method: 'cash', amount: 160.96 })).body;
    assert.equal(paid.status, 'paid');
    const reopened = (await call('POST', `/api/invoices/${inv.id}/lines`, { description: 'Étui simple', unit_price: 20 })).body;
    assert.equal(reopened.status, 'partial');
    assert.equal(reopened.total, 183.96);
    assert.equal(reopened.balance, 23);
    // a void invoice refuses new lines
    await call('POST', `/api/invoices/${inv.id}/void`);
    assert.equal((await call('POST', `/api/invoices/${inv.id}/lines`, { description: 'X', unit_price: 1 })).status, 400);
  });

  await t.test('two tax rates split on the invoice', async () => {
    // defaults: TPS 5% + TVQ 9.975%, both on the taxable base
    const inv = (await call('POST', '/api/invoices', { lines: [{ description: 'Screen', unit_price: 100, taxable: 1 }] })).body;
    assert.equal(inv.subtotal, 100);
    assert.equal(inv.tax1, 5);
    assert.equal(inv.tax2, 9.98);
    assert.equal(inv.tax, 14.98);
    assert.equal(inv.total, 114.98);
    // non-taxable line → no tax at all
    const free = (await call('POST', '/api/invoices', { lines: [{ description: 'Gift', unit_price: 50, taxable: 0 }] })).body;
    assert.equal(free.tax1, 0);
    assert.equal(free.tax2, 0);
    assert.equal(free.total, 50);
    // discount is spread over the taxable base for both taxes
    const disc = (await call('POST', '/api/invoices', { lines: [{ description: 'Screen', unit_price: 100, taxable: 1 }], discount: 10 })).body;
    assert.equal(disc.tax1, 4.5);
    assert.equal(disc.tax2, 8.98);
    assert.equal(disc.total, 103.48);
    // reports split the two taxes (tax stays the sum)
    const rep = (await call('GET', '/api/reports')).body;
    assert.equal(typeof rep.sales.tax1, 'number');
    assert.equal(typeof rep.sales.tax2, 'number');
    assert.ok(Math.abs((rep.sales.tax1 + rep.sales.tax2) - rep.sales.tax) < 0.01);
    // second rate is validated and can be turned off
    assert.equal((await call('PUT', '/api/settings', { tax_rate_2: -1 })).status, 400);
    await call('PUT', '/api/settings', { tax_rate_2: 0 });
    const off = (await call('POST', '/api/invoices', { lines: [{ description: 'Screen', unit_price: 100, taxable: 1 }] })).body;
    assert.equal(off.tax1, 5);
    assert.equal(off.tax2, 0);
    assert.equal(off.total, 105);
    await call('PUT', '/api/settings', { tax_rate_2: 9.975 });
  });

  await t.test('POS sale can be tax-inclusive: taxes are extracted, total is the price', async () => {
    // Étui simple 15 $ + Étui premium 20 $ = 35,00 $ tout compris (15 + 20 = 35, pas 30)
    const incl = (await call('POST', '/api/invoices', { tax_inclusive: true, lines: [
      { description: 'Étui simple', unit_price: 15, taxable: 1 },
      { description: 'Étui premium', unit_price: 20, taxable: 1 },
    ] })).body;
    assert.equal(incl.tax_inclusive, 1);
    assert.equal(incl.subtotal, 35);
    // base 35 / 1,14975 = 30,44 ; TPS 1,52 ; TVQ 3,04 (absorbs the rounding)
    assert.equal(incl.tax1, 1.52);
    assert.equal(incl.tax2, 3.04);
    assert.equal(incl.tax, 4.56);
    assert.equal(incl.total, 35);
    assert.equal(incl.subtotal - incl.discount, incl.total);
    // same sale, taxes added (default) → 35 + 1,75 + 3,49 = 40,24
    const excl = (await call('POST', '/api/invoices', { lines: [
      { description: 'Étui simple', unit_price: 15, taxable: 1 },
      { description: 'Étui premium', unit_price: 20, taxable: 1 },
    ] })).body;
    assert.equal(excl.tax_inclusive, 0);
    assert.equal(excl.subtotal, 35);
    assert.equal(excl.tax1, 1.75);
    assert.equal(excl.tax2, 3.49);
    assert.equal(excl.total, 40.24);
    // discount is spread the same way when taxes are included (15 − 3 = 12 tout compris)
    const disc = (await call('POST', '/api/invoices', { tax_inclusive: true, discount: 3, lines: [{ description: 'Étui simple', unit_price: 15, taxable: 1 }] })).body;
    assert.equal(disc.total, 12);
    assert.equal(disc.tax1, 0.52);
    assert.equal(disc.tax2, 1.04);
    // non-taxable line: no tax extracted from it
    const free = (await call('POST', '/api/invoices', { tax_inclusive: true, lines: [{ description: 'Gift', unit_price: 50, taxable: 0 }] })).body;
    assert.equal(free.tax1, 0);
    assert.equal(free.tax2, 0);
    assert.equal(free.total, 50);
    // re-reading the invoice keeps the flag; old invoices stay tax-added
    const again = (await call('GET', `/api/invoices/${incl.id}`)).body;
    assert.equal(again.tax_inclusive, 1);
    assert.equal(again.total, 35);
    const old = (await call('GET', `/api/invoices/${excl.id}`)).body;
    assert.equal(old.tax_inclusive, 0);
    assert.equal(old.total, 40.24);
  });

  await t.test('POS sale line description can name the phone model', async () => {
    // the model typed at sale time (e.g. iPhone 18 Pro Max) is stored on the invoice line
    const item = (await call('POST', '/api/items', { name: 'Tempered glass écran', category: 'Tempered glass', price: 15, taxable: 1 })).body;
    const inv = (await call('POST', '/api/invoices', { lines: [
      { item_id: item.id, description: 'Tempered glass écran — iPhone 18 Pro Max', qty: 1, unit_price: 15, taxable: 1 },
    ] })).body;
    const again = (await call('GET', `/api/invoices/${inv.id}`)).body;
    assert.equal(again.lines[0].description, 'Tempered glass écran — iPhone 18 Pro Max');
    assert.equal(again.total, 17.25);
    // without a description, the line falls back to the item name
    const inv2 = (await call('POST', '/api/invoices', { lines: [
      { item_id: item.id, qty: 1, unit_price: 15, taxable: 1 },
    ] })).body;
    const again2 = (await call('GET', `/api/invoices/${inv2.id}`)).body;
    assert.equal(again2.lines[0].description, 'Tempered glass écran');
  });

  await t.test('POS sections setting round-trips and matches categories ignoring case and accents', async () => {
    // defaults come from the code when the key is absent from the database
    assert.deepEqual((await call('GET', '/api/settings')).body.pos_sections, ['Étuis', 'Tempered glass', 'Câble', 'Cube de charge', 'Réparation']);
    assert.equal((await call('PUT', '/api/settings', { pos_sections: 'not a list' })).status, 400);
    await call('PUT', '/api/settings', { pos_sections: ['  Étuis ', '', 'Câble', 'Câble'] });
    assert.deepEqual((await call('GET', '/api/settings')).body.pos_sections, ['Étuis', 'Câble']);
    await call('PUT', '/api/settings', { pos_sections: ['Étuis', 'Tempered glass', 'Câble', 'Cube de charge', 'Réparation'] });
    const { normalizeSection, sectionMatches } = require('../src/services');
    assert.equal(normalizeSection('Étuis'), 'etuis');
    assert.equal(normalizeSection('  CÂBLE '), 'cable');
    assert.ok(sectionMatches('etuis', 'Étuis'));
    assert.ok(sectionMatches('TEMPERED GLASS', 'Tempered glass'));
    assert.ok(!sectionMatches('Câble', 'Étuis'));
    assert.ok(!sectionMatches('', 'Étuis'));
  });

  await t.test('retail sale deducts stock, void returns it', async () => {
    const inv = (await call('POST', '/api/invoices', { lines: [{ item_id: part.id, qty: 1 }] })).body;
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, 1);
    await call('POST', `/api/invoices/${inv.id}/void`);
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, 2);
  });

  await t.test('purchase order receive adds stock', async () => {
    const po = (await call('POST', '/api/purchase-orders', { supplier: 'Parts4Cells', lines: [{ item_id: part.id, qty: 5 }] })).body;
    const rec = (await call('POST', `/api/purchase-orders/${po.id}/receive`, {})).body;
    assert.equal(rec.status, 'received');
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, 7);
  });

  await t.test('supplier product link on item and PO; no MobileSentrix API routes', async () => {
    const item = (await call('POST', '/api/items', { name: 'Écran iPhone 13', category: 'Réparation', kind: 'part', cost: 60, price: 79.99, supplier: 'MobileSentrix', supplier_sku: 'MS13SCR', supplier_url: 'https://www.mobilesentrix.ca/example-product' })).body;
    assert.equal(item.supplier_url, 'https://www.mobilesentrix.ca/example-product');
    const bad = await call('PUT', `/api/items/${item.id}`, { supplier_url: 'javascript:alert(1)' });
    assert.equal(bad.status, 400, 'non-http product links are refused');
    const po = (await call('POST', '/api/purchase-orders', { supplier: 'MobileSentrix', lines: [{ item_id: item.id, qty: 2 }] })).body;
    assert.equal(po.lines[0].supplier_url, 'https://www.mobilesentrix.ca/example-product');
    assert.equal((await call('GET', '/api/suppliers/mobilesentrix/status')).status, 404);
    assert.equal((await call('PUT', '/api/suppliers/mobilesentrix/credentials', {})).status, 404);
  });

  await t.test('ticket part request lands in dedicated Pièces à commander PO; stock only on receipt', async () => {
    const tk3 = (await call('POST', '/api/tickets', { customer_id: cust.id, brand: 'Apple', model: 'iPhone 14', issue: 'écran cassé' })).body;
    const r1 = await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: 'Écran iPhone 14 premium', qty: 1, supplier: 'MobileSentrix', supplier_url: 'https://www.mobilesentrix.ca/ecran-14', unit_cost: 95 });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.po.source, 'ticket_parts');
    assert.equal(r1.body.po.status, 'draft', 'draft = à commander');
    assert.equal(r1.body.po.lines[0].ticket_number, tk3.number);
    assert.equal(r1.body.po.lines[0].customer_name, 'Ana');
    assert.equal(r1.body.po.lines[0].supplier_url, 'https://www.mobilesentrix.ca/ecran-14');
    // second request, same supplier: same open PO, new line; other supplier: its own PO
    const r2 = (await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: 'Batterie iPhone 14', qty: 2, supplier: 'MobileSentrix' })).body;
    assert.equal(r2.po.id, r1.body.po.id);
    assert.equal(r2.po.lines.length, 2);
    const r3 = (await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: 'Port de charge iPhone 14', supplier: 'MTech' })).body;
    assert.notEqual(r3.po.id, r1.body.po.id);
    // stock untouched until receipt, then only the received qty enters
    assert.equal((await call('GET', `/api/items/${r1.body.item_id}`)).body.stock, 0);
    await call('POST', `/api/purchase-orders/${r1.body.po.id}/status`, { status: 'ordered' });
    assert.equal((await call('GET', `/api/items/${r1.body.item_id}`)).body.stock, 0, 'ordered does not move stock');
    const after = (await call('POST', `/api/purchase-orders/${r1.body.po.id}/receive`, { lines: [{ line_id: r1.body.line_id, qty: 1 }] })).body;
    assert.equal(after.status, 'partial');
    assert.equal((await call('GET', `/api/items/${r1.body.item_id}`)).body.stock, 1);
    // a new request after ordering starts a fresh draft PO instead of joining the ordered one
    const r4 = (await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: 'Caméra iPhone 14', supplier: 'MobileSentrix' })).body;
    assert.notEqual(r4.po.id, r1.body.po.id);
    assert.equal(r4.po.status, 'draft');
    // validation + ticket note
    assert.equal((await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: '  ' })).status, 400);
    assert.equal((await call('POST', `/api/tickets/${tk3.id}/part-request`, { name: 'X', supplier_url: 'javascript:alert(1)' })).status, 400);
    const notes = (await call('GET', `/api/tickets/${tk3.id}`)).body.notes;
    assert.ok(notes.some((n) => n.body.includes('Pièce à commander : Écran iPhone 14 premium')));
    // frontend: button on ticket + dedicated section on Purchase Orders
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.ok(appJs.includes('Pièce à commander'));
    assert.ok(appJs.includes('Pièces à commander (tickets)'));
  });

  await t.test('deposits apply to the invoice; repair-type profit, job time and commission show in reports', async () => {
    await call('PUT', '/api/settings', { ticket_custom_fields: ['VIN'], commission_basis: 'profit' });
    const me = (await call('GET', '/api/me')).body;
    await call('PUT', `/api/users/${me.id}`, { commission_rate: 10 });
    const tk2 = (await call('POST', '/api/tickets', { customer_id: cust.id, brand: 'Apple', model: 'iPhone 13', issue: 'battery', repair_type: 'Battery replacement', custom: { VIN: 'ABC123' }, assigned_to: me.id, deposit: { amount: 20, method: 'cash' } })).body;
    assert.equal(tk2.deposit_total, 20);
    assert.equal(tk2.custom.VIN, 'ABC123');
    await call('POST', `/api/tickets/${tk2.id}/items`, { item_id: part.id });           // part cost 50
    await call('POST', `/api/tickets/${tk2.id}/items`, { description: 'Labor', unit_price: 30 });
    await call('POST', `/api/tickets/${tk2.id}/timer/start`);
    assert.ok((await call('GET', '/api/me')).body.running_timer);
    await call('POST', `/api/tickets/${tk2.id}/timer/stop`);
    await call('POST', `/api/tickets/${tk2.id}/time`, { minutes: 90 });
    const inv = (await call('POST', `/api/tickets/${tk2.id}/invoice`)).body;
    assert.equal(inv.paid, 20);
    assert.equal(inv.status, 'partial');
    assert.equal((await call('POST', `/api/tickets/${tk2.id}/deposits`, { amount: 5 })).status, 400); // invoiced → no more deposits
    // voiding returns the deposit to the ticket; re-invoicing applies it again
    await call('POST', `/api/invoices/${inv.id}/void`);
    assert.equal((await call('GET', `/api/tickets/${tk2.id}`)).body.deposit_total, 20);
    const inv2 = (await call('POST', `/api/tickets/${tk2.id}/invoice`)).body;
    assert.equal(inv2.paid, 20);
    await call('PUT', `/api/tickets/${tk2.id}`, { status: 'Completed' });
    const rep = (await call('GET', '/api/reports')).body;
    const bt = rep.by_repair_type.find((x) => x.repair_type === 'Battery replacement');
    assert.equal(bt.jobs, 1); assert.equal(bt.revenue, 150); assert.equal(bt.cost, 50); assert.equal(bt.profit, 100);
    const tech = rep.by_technician.find((x) => x.id === me.id);
    assert.ok(tech.hours >= 1.5);
    assert.equal(tech.commission, 10); // 10% of 100 profit
  });

  await t.test('webhooks validate URLs', async () => {
    assert.equal((await call('PUT', '/api/settings', { webhooks: [{ url: 'http://insecure.example' }] })).status, 400);
    const ok = await call('PUT', '/api/settings', { webhooks: [{ url: 'https://example.com/hook', events: ['ticket.created', 'bogus'] }] });
    assert.deepEqual(ok.body.webhooks, [{ url: 'https://example.com/hook', events: ['ticket.created'] }]);
    await call('PUT', '/api/settings', { webhooks: [] });
  });

  await t.test('regressions from the pre-release review', async () => {
    // payments: no negatives, no overpaying, store credit can't be overspent and is refunded on void
    const c2 = (await call('POST', '/api/customers', { first_name: 'Credit' })).body;
    await call('POST', `/api/customers/${c2.id}/store-credit`, { amount: 100 });
    const sale = (await call('POST', '/api/invoices', { customer_id: c2.id, lines: [{ description: 'Case', unit_price: 10, taxable: 0 }] })).body;
    assert.equal((await call('POST', `/api/invoices/${sale.id}/payments`, { method: 'store_credit', amount: -500 })).status, 400);
    assert.equal((await call('POST', `/api/invoices/${sale.id}/payments`, { method: 'store_credit', amount: 100 })).status, 400);
    await call('POST', `/api/invoices/${sale.id}/payments`, { method: 'store_credit', amount: 10 });
    assert.equal((await call('GET', `/api/customers/${c2.id}`)).body.store_credit, 90);
    await call('POST', `/api/invoices/${sale.id}/void`);
    assert.equal((await call('GET', `/api/customers/${c2.id}`)).body.store_credit, 100);
    // negative quantities and discounts are rejected / ignored
    assert.equal((await call('POST', '/api/invoices', { lines: [{ item_id: part.id, qty: -100 }] })).status, 400);
    const neg = (await call('POST', '/api/invoices', { lines: [{ description: 'X', unit_price: 100, taxable: 0 }], discount: -50 })).body;
    assert.equal(neg.total, 100);
    // extra retail line on a ticket invoice: stock comes back on void
    const tk3 = (await call('POST', '/api/tickets', { customer_id: cust.id, issue: 'x' })).body;
    const before = (await call('GET', `/api/items/${part.id}`)).body.stock;
    const ti = (await call('POST', `/api/tickets/${tk3.id}/invoice`, { lines: [{ item_id: part.id, qty: 2 }] })).body;
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, before - 2);
    // invoiced tickets are locked
    assert.equal((await call('POST', `/api/tickets/${tk3.id}/items`, { item_id: part.id })).status, 400);
    await call('POST', `/api/invoices/${ti.id}/void`);
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, before);
    // numeric fields can't carry HTML
    const tk4 = (await call('POST', '/api/tickets', { customer_id: cust.id, issue: 'x', warranty_days: '<img src=x onerror=alert(1)>' })).body;
    assert.equal(typeof tk4.warranty_days, 'number');
    // settings validation
    assert.equal((await call('PUT', '/api/settings', { ticket_statuses: [] })).status, 400);
    // blank stock count does not zero the stock
    const st = (await call('GET', `/api/items/${part.id}`)).body.stock;
    await call('POST', '/api/stock-count', { counts: [{ item_id: part.id, counted: '' }] });
    assert.equal((await call('GET', `/api/items/${part.id}`)).body.stock, st);
    // cross-site cookie write is blocked
    assert.equal((await call('POST', '/api/customers', { first_name: 'Evil' }, { origin: 'https://evil.example' })).status, 403);
    // forged forwarded host does not change the public URL
    await call('GET', '/health', null, { 'x-forwarded-host': 'evil.example' });
    assert.ok(!String((await call('GET', '/api/settings')).body.public_url).includes('evil'));
    // a bad % escape is a 400, not a crash
    assert.equal((await call('GET', '/api/tickets/%E0')).status, 400);
  });

  await t.test('POS loads the whole catalog, not just the first 200 items', async () => {
    // A shop with a large repair catalog (hundreds of priced repairs) must find any
    // item from the POS search box. The server defaults item lists to 200 rows, so
    // the POS has to ask for more — otherwise items past the first 200 alphabetically
    // never load and the search reports no match for them.
    const bulk = Array.from({ length: 250 }, (_, i) => ({ name: `Bulk-${String(i).padStart(3, '0')}`, sku: `BULK-${i}`, kind: 'service', price: 10 }));
    assert.equal((await call('POST', '/api/items/import', { items: bulk })).status, 200);
    const all = (await call('GET', '/api/items?limit=5000')).body;
    assert.ok(all.length >= 250, `expected the full catalog, got ${all.length}`);
    assert.ok(all.some((x) => x.sku === 'BULK-249'));
    assert.equal((await call('GET', '/api/items')).body.length, 200, 'default list stays capped at 200');
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.ok(appJs.includes("GET('/items?limit=5000')"), 'POS must request the full catalog');
  });

  await t.test('API key creation uses an inline name field, not a native prompt', async () => {
    // A native prompt() for the key name is auto-dismissed by automated browsers
    // and awkward on mobile, so no key could be created from it at all.
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.ok(appJs.includes('id="nkname"'), 'key name field must exist on the settings page');
    assert.ok(!appJs.includes("prompt('Name this key"), 'key creation must not use a native prompt');
  });

  await t.test('Parts4Cells integration is always on and cannot be disabled', async () => {
    await call('POST', '/api/items', { name: 'Low part', cost: 5, price: 10, stock: 0, min_stock: 2 });
    await call('PUT', '/api/settings', { p4c_enabled: false, p4c_search_url: 'https://other.example/?q={query}' });
    const st = (await call('GET', '/api/settings')).body;
    assert.equal(st.p4c_enabled, true);
    assert.ok(st.p4c_search_url.startsWith('https://parts4cells.com/'));
    const list = (await call('GET', '/api/parts-order-list')).body;
    assert.ok(list.length && list.every((r) => r.parts4cells_url.startsWith('https://parts4cells.com/')));
    // Links carry only a fixed source tag, never anything about the shop.
    for (const r of list) {
      const u = new URL(r.parts4cells_url);
      assert.deepEqual([...u.searchParams.keys()].sort(), ['q', 'utm_campaign', 'utm_medium', 'utm_source']);
      assert.equal(u.searchParams.get('utm_source'), 'openrepairpos');
    }
  });


  await t.test('loyalty points: 1 $ before taxes = 1 point, 100 points = 10 $ off in tranches', async () => {
    const lc = (await call('POST', '/api/customers', { first_name: 'Loyal', phone: '514-555-0199' })).body;
    const buy = async (price, extra = {}) => (await call('POST', '/api/invoices', {
      customer_id: lc.id, lines: [{ description: 'Achat fidélité', unit_price: price, taxable: 1 }],
      payments: [{ method: 'cash' }], ...extra,
    }));
    const points = async () => (await call('GET', `/api/customers/${lc.id}/loyalty`)).body;
    // $10.99 before taxes = 10 points (floor, taxes earn nothing)
    const first = (await buy(10.99)).body;
    assert.equal(first.loyalty_points_earned, 10);
    let loy = await points();
    assert.deepEqual([loy.points, loy.redeemable, loy.points_per_reward, loy.reward], [10, 0, 100, 10]);
    // Repair invoice: points only once fully paid, on the pre-tax amount
    const tk2 = (await call('POST', '/api/tickets', { customer_id: lc.id, brand: 'Apple', model: 'iPhone 12', issue: 'battery' })).body;
    await call('POST', `/api/tickets/${tk2.id}/items`, { description: 'Labor', unit_price: 50 });
    const repairInv = (await call('POST', `/api/tickets/${tk2.id}/invoice`)).body;
    assert.equal((await points()).points, 10); // unpaid repair earns nothing yet
    await call('POST', `/api/invoices/${repairInv.id}/payments`, { method: 'card', amount: repairInv.total });
    assert.equal((await points()).points, 60);
    // Not enough points yet: redemption refused
    assert.equal((await buy(50, { use_loyalty_credit: true })).status, 400);
    // Reach 260 points, then redeem two $10 tranches on a $100 sale.
    // The $20 comes off before taxes: $80 taxable (TPS 4.00 + TVQ 7.98),
    // total 91.98. The sale earns on $80 (loyalty discount excluded).
    await buy(200);
    assert.equal((await points()).points, 260);
    const used = (await buy(100, { use_loyalty_credit: true })).body;
    assert.equal(used.loyalty_credit_used, 20);
    assert.equal(used.loyalty_points_used, 200);
    assert.equal(used.discount, 0); // loyalty amount is stored separately from ordinary discount
    assert.equal(used.tax1, 4);
    assert.equal(used.tax2, 7.98);
    assert.equal(used.total, 91.98);
    assert.equal(used.loyalty_points_earned, 80);
    loy = await points();
    assert.deepEqual([loy.points, loy.redeemable], [140, 10]);
    // Tranches are capped by the sale: $15 sale takes one $10 tranche only,
    // taxes on the remaining $5, earns on that $5.
    const capped = (await buy(15, { use_loyalty_credit: true })).body;
    assert.equal(capped.loyalty_credit_used, 10);
    assert.equal(capped.loyalty_points_used, 100);
    assert.equal(capped.tax, 0.75); // TPS 0.25 + TVQ 0.50 on the remaining $5
    assert.equal(capped.total, 5.75); // 15 - 10 loyalty + 0.75 taxes
    assert.equal(capped.loyalty_points_earned, 5);
    assert.equal((await points()).points, 45);
    // Voiding gives the spent points back and takes the earned ones away
    await call('POST', `/api/invoices/${capped.id}/void`);
    assert.equal((await points()).points, 140);
    // Voiding an invoice whose earned points were already spent is blocked:
    // earn 100, spend them, then the earning invoice cannot be voided.
    const earner = (await buy(100)).body; // 140 + 100 = 240
    const spender = (await buy(25, { use_loyalty_credit: true })).body; // -200 pts, +5 earned
    assert.equal(spender.loyalty_points_used, 200);
    assert.equal((await points()).points, 45);
    assert.equal((await call('POST', `/api/invoices/${earner.id}/void`)).status, 400);
    await call('POST', `/api/invoices/${spender.id}/void`); // points come back
    assert.equal((await points()).points, 240);
    assert.equal((await call('POST', `/api/invoices/${earner.id}/void`)).status, 200);
    assert.equal((await points()).points, 140);
    // Redeem on an existing unpaid invoice (ticket flow), once only
    const pending = (await call('POST', '/api/invoices', { customer_id: lc.id, lines: [{ description: 'Écran', unit_price: 100, taxable: 1 }] })).body;
    const applied = (await call('POST', `/api/invoices/${pending.id}/loyalty-credit`)).body;
    assert.equal(applied.loyalty_credit_used, 10); // 140 points = one tranche
    assert.equal(applied.tax1, 4.5); // $100 - $10 loyalty = $90 taxable
    assert.equal(applied.tax2, 8.98);
    assert.equal(applied.total, 103.48); // 90 + TPS 4.50 + TVQ 8.98
    assert.equal((await call('POST', `/api/invoices/${pending.id}/loyalty-credit`)).status, 400);
    assert.equal((await points()).points, 40);
    // Mehdi's example: a $10 item paid with 100 points costs $0 total,
    // taxes included, and earns nothing. Adding a line afterwards keeps
    // the loyalty discount before taxes; voiding returns the points.
    const zc = (await call('POST', '/api/customers', { first_name: 'Zero', phone: '514-555-0111' })).body;
    const zbuy = async (price, extra = {}) => (await call('POST', '/api/invoices', {
      customer_id: zc.id, lines: [{ description: 'Article', unit_price: price, taxable: 1 }],
      payments: [{ method: 'cash' }], ...extra,
    })).body;
    await zbuy(100); // earns 100 points
    const zero = await zbuy(10, { use_loyalty_credit: true });
    assert.equal(zero.loyalty_credit_used, 10);
    assert.equal(zero.tax, 0);
    assert.equal(zero.total, 0);
    assert.equal(zero.status, 'paid');
    assert.equal(zero.loyalty_points_earned, 0);
    assert.equal((await call('GET', `/api/customers/${zc.id}/loyalty`)).body.points, 0);
    const grown = (await call('POST', `/api/invoices/${zero.id}/lines`, { description: 'Extra', unit_price: 10 })).body;
    assert.equal(grown.tax, 1.5); // $20 - $10 loyalty = $10 taxable
    assert.equal(grown.total, 11.5);
    await call('POST', `/api/invoices/${zero.id}/void`);
    assert.equal((await call('GET', `/api/customers/${zc.id}/loyalty`)).body.points, 100);
    // Public balance page by code: points only, no phone/email
    loy = await points();
    const pub = (await call('GET', `/api/loyalty/${loy.code}`, null, { cookie: '' })).body;
    assert.equal(pub.first_name, 'Loyal');
    assert.deepEqual([pub.points, pub.points_per_reward, pub.reward], [40, 100, 10]);
    assert.ok(!JSON.stringify(pub).includes('514-555-0199'));
    const page = await fetch(base + '/loyalty/' + loy.code);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Carte de fidélité/);
    // Barcode scan at the till: staff lookup by loyalty code attaches the
    // customer with the points; bad/unknown codes fail, public cannot use it.
    const scanned = await call('GET', `/api/customers/by-loyalty/${loy.code}`);
    assert.equal(scanned.status, 200);
    assert.equal(scanned.body.id, lc.id);
    assert.equal(scanned.body.loyalty_points, 40);
    assert.equal(scanned.body.loyalty.points, 40);
    assert.equal((await call('GET', `/api/customers/by-loyalty/${loy.code.toUpperCase()}`)).body.id, lc.id);
    assert.equal((await call('GET', '/api/customers/by-loyalty/not-a-code')).status, 400);
    assert.equal((await call('GET', '/api/customers/by-loyalty/000000000000000000')).status, 404);
    assert.equal((await call('GET', `/api/customers/by-loyalty/${loy.code}`, null, { cookie: '' })).status, 401);
    // POS/customer UI strings
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.match(appJs, /Fidélité : \$\{points\} points/);
    assert.match(appJs, /Appliquer le rabais fidélité/);
    assert.match(appJs, /Appliquer 10 % bienvenue \(max 20 \$\)/);
    assert.match(appJs, /use_welcome_discount/);
    assert.match(appJs, /Scanner la carte de fidélité du client/);
    assert.match(appJs, /\/customers\/by-loyalty\//);
    const barcodeJs = await (await fetch(base + '/barcode.js')).text();
    assert.match(barcodeJs, /code128SVG/);
    const loyaltyJs = await (await fetch(base + '/loyalty.js')).text();
    assert.match(loyaltyJs, /Présentez ce code-barres à la caisse/);
    assert.match(loyaltyJs, /100 points = /);
    assert.match(loyaltyJs, /10 % de rabais sur ton premier achat, jusqu'à 20 \$/);
    // Staff loyalty list: only card holders, richest balance first, totals
    // in circulation, search by name/phone, no card code leaked.
    const noCard = (await call('POST', '/api/customers', { first_name: 'Sanscarte', phone: '514-555-0100' })).body;
    const list = await call('GET', '/api/loyalty-members?limit=5000');
    assert.equal(list.status, 200);
    const ids = list.body.members.map((m) => m.id);
    assert.ok(ids.includes(lc.id) && ids.includes(zc.id));
    assert.ok(!ids.includes(noCard.id)); // no card created = not listed
    const sorted = [...list.body.members].sort((a, b) => b.points - a.points);
    assert.deepEqual(list.body.members.map((m) => m.points), sorted.map((m) => m.points));
    const loyalRow = list.body.members.find((m) => m.id === lc.id);
    assert.deepEqual([loyalRow.points, loyalRow.redeemable, loyalRow.phone], [40, 0, '514-555-0199']);
    const zeroRow = list.body.members.find((m) => m.id === zc.id);
    assert.deepEqual([zeroRow.points, zeroRow.redeemable], [100, 10]);
    assert.equal(list.body.totals.cards, list.body.members.length);
    assert.equal(list.body.totals.points, list.body.members.reduce((s, m) => s + m.points, 0));
    assert.equal(list.body.totals.redeemable, list.body.members.reduce((s, m) => s + m.redeemable, 0));
    assert.ok(!JSON.stringify(list.body).includes(loy.code));
    const byPhone = (await call('GET', '/api/loyalty-members?q=5550199')).body;
    assert.deepEqual(byPhone.members.map((m) => m.id), [lc.id]);
    assert.equal(byPhone.totals.cards, list.body.totals.cards); // totals stay global while searching
    const byName = (await call('GET', '/api/loyalty-members?q=Zero')).body;
    assert.ok(byName.members.some((m) => m.id === zc.id));
    assert.equal((await call('GET', '/api/loyalty-members', null, { cookie: '' })).status, 401);
    assert.match(appJs, /#\/loyalty', 'Fidélité'/);
    assert.match(appJs, /\/loyalty-members/);
    assert.match(appJs, /Points en circulation/);
  });

  await t.test('loyalty welcome: new cards get 10% off once (max $20), never stacked with points', async () => {
    const wc = (await call('POST', '/api/customers', { first_name: 'Bienvenue', phone: '514-555-0144' })).body;
    const wloy = async () => (await call('GET', `/api/customers/${wc.id}/loyalty`)).body;
    // Creating the card in the till grants the offer; looking again does not re-grant it later.
    let loy = await wloy();
    assert.deepEqual([loy.welcome_discount_available, loy.welcome_discount_percent, loy.welcome_discount_max], [true, 10, 20]);
    const wbuy = async (price, extra = {}) => call('POST', '/api/invoices', {
      customer_id: wc.id, lines: [{ description: 'Premier achat', unit_price: price, taxable: 1 }],
      payments: [{ method: 'cash' }], ...extra,
    });
    // 10% off the pre-tax amount: $100 - $10 welcome = $90 taxable,
    // total 103.48, and the sale earns points on the $90 actually paid.
    const first = (await wbuy(100, { use_welcome_discount: true })).body;
    assert.equal(first.loyalty_welcome_discount, 10);
    assert.equal(first.loyalty_welcome_used, 1);
    assert.equal(first.discount, 0); // stored separately from ordinary discount
    assert.equal(first.tax1, 4.5);
    assert.equal(first.tax2, 8.98);
    assert.equal(first.total, 103.48);
    assert.equal(first.loyalty_points_earned, 90);
    loy = await wloy();
    assert.deepEqual([loy.points, loy.welcome_discount_available], [90, false]);
    // Once only: a second use is refused and changes nothing.
    assert.equal((await wbuy(100, { use_welcome_discount: true })).status, 400);
    assert.equal((await wloy()).points, 90);
    // Voiding hands the offer back (and takes the earned points away).
    await call('POST', `/api/invoices/${first.id}/void`);
    loy = await wloy();
    assert.deepEqual([loy.points, loy.welcome_discount_available], [0, true]);
    // Earn 100 points without touching the welcome offer, then both
    // together are refused and neither is consumed.
    await wbuy(100);
    assert.equal((await wbuy(100, { use_welcome_discount: true, use_loyalty_credit: true })).status, 400);
    loy = await wloy();
    assert.deepEqual([loy.points, loy.welcome_discount_available], [100, true]);
    // Points alone still work and leave the welcome offer for later.
    const pointsSale = (await wbuy(100, { use_loyalty_credit: true })).body;
    assert.equal(pointsSale.loyalty_credit_used, 10);
    assert.equal(pointsSale.loyalty_welcome_used, 0);
    loy = await wloy();
    assert.deepEqual([loy.points, loy.welcome_discount_available], [90, true]);
    // Apply the welcome discount to an existing unpaid invoice, once;
    // points cannot be stacked on it afterwards.
    const pending = (await call('POST', '/api/invoices', { customer_id: wc.id, lines: [{ description: 'Écran', unit_price: 100, taxable: 1 }] })).body;
    const applied = (await call('POST', `/api/invoices/${pending.id}/loyalty-welcome`)).body;
    assert.equal(applied.loyalty_welcome_discount, 10);
    assert.equal(applied.total, 103.48);
    assert.equal((await call('POST', `/api/invoices/${pending.id}/loyalty-welcome`)).status, 400);
    assert.equal((await call('POST', `/api/invoices/${pending.id}/loyalty-credit`)).status, 400);
    assert.equal((await wloy()).welcome_discount_available, false);
    // The staff list flags who still has the offer.
    const list = (await call('GET', '/api/loyalty-members?q=Bienvenue')).body;
    assert.equal(list.members[0].welcome_discount_available, false);
    assert.equal(typeof list.totals.welcome_available, 'number');
    // Tax-inclusive sale: 10% of the pre-tax base inside the price
    // ($114.98 incl. taxes = $100 before taxes, so $10 welcome, $103.48 due).
    const tc = (await call('POST', '/api/customers', { first_name: 'Taxincl', phone: '514-555-0145' })).body;
    await call('GET', `/api/customers/${tc.id}/loyalty`);
    const incl = (await call('POST', '/api/invoices', {
      customer_id: tc.id, lines: [{ description: 'Écran taxes incluses', unit_price: 114.98, taxable: 1 }],
      tax_inclusive: true, use_welcome_discount: true, payments: [{ method: 'cash' }],
    })).body;
    assert.equal(incl.loyalty_welcome_discount, 10);
    assert.equal(incl.total, 103.48);
    assert.equal(incl.loyalty_points_earned, 90);
    // Cap: 10% of a $300 pre-tax purchase would be $30, but the welcome
    // discount stops at $20, so $280 stays taxable (total 321.93) and
    // the sale earns points on the $280 actually paid.
    const cc = (await call('POST', '/api/customers', { first_name: 'Plafond', phone: '514-555-0146' })).body;
    await call('GET', `/api/customers/${cc.id}/loyalty`);
    const capped = (await call('POST', '/api/invoices', {
      customer_id: cc.id, lines: [{ description: 'Gros premier achat', unit_price: 300, taxable: 1 }],
      use_welcome_discount: true, payments: [{ method: 'cash' }],
    })).body;
    assert.equal(capped.loyalty_welcome_discount, 20);
    assert.equal(capped.tax1, 14);
    assert.equal(capped.tax2, 27.93);
    assert.equal(capped.total, 321.93);
    assert.equal(capped.loyalty_points_earned, 280);
  });

  await t.test('google wallet: no button without credentials, signed save link with them', async () => {
    const gc = (await call('POST', '/api/customers', { first_name: 'Wallet', phone: '514-555-0177' })).body;
    const gloy = (await call('GET', `/api/customers/${gc.id}/loyalty`)).body;
    // Not configured in this test environment: no link, page still works.
    const pub = (await call('GET', `/api/loyalty/${gloy.code}`, null, { cookie: '' })).body;
    assert.equal(pub.google_wallet_url, null);
    assert.ok(!JSON.stringify(pub).includes('514-555-0177'));
    // With a (throwaway) service-account key, the module signs a real RS256
    // savetowallet JWT carrying the class + this customer's object.
    const crypto = require('node:crypto');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000012345678';
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL = 'wallet@test.iam.gserviceaccount.com';
    process.env.GOOGLE_WALLET_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n');
    try {
      const gw = require('../src/google-wallet');
      assert.equal(gw.configured(), true);
      const url = await gw.saveUrl(
        { first_name: 'Wallet', loyalty_code: gloy.code },
        { points: 260, redeemable: 20, welcome_discount_available: true },
        { store_name: 'StationCell' }, 'https://openrepairpos.example');
      assert.ok(url.startsWith('https://pay.google.com/gp/v/save/'));
      const [h, body, sig] = url.split('/').pop().split('.');
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
      assert.equal(claims.typ, 'savetowallet');
      assert.equal(claims.iss, 'wallet@test.iam.gserviceaccount.com');
      assert.equal(claims.payload.loyaltyClasses[0].id, '3388000000012345678.loyalty_card');
      assert.equal(claims.payload.loyaltyClasses[0].reviewStatus, 'UNDER_REVIEW');
      assert.equal(claims.payload.loyaltyClasses[0].issuerName, 'StationCell');
      assert.equal(claims.payload.loyaltyClasses[0].programName, 'Fidélité');
      assert.equal(claims.payload.loyaltyClasses[0].programLogo.sourceUri.uri, 'https://openrepairpos.example/wallet-logo.png');
      assert.equal(claims.payload.loyaltyClasses[0].heroImage.sourceUri.uri, 'https://openrepairpos.example/wallet-hero-points.png');
      const obj = claims.payload.loyaltyObjects[0];
      assert.equal(obj.id, `3388000000012345678.loyalty_v5_${gloy.code}`);
      assert.equal(obj.loyaltyPoints.label, 'Points');
      assert.equal(obj.loyaltyPoints.balance.string, '260 pts');
      assert.equal(obj.secondaryLoyaltyPoints.balance.string, '20.00 $');
      assert.equal(obj.barcode.type, 'CODE_128');
      assert.match(claims.payload.loyaltyClasses[0].textModulesData[0].body, /100 points = 10 \$ de rabais/);
      assert.match(claims.payload.loyaltyClasses[0].textModulesData[0].body, /10 % de rabais sur ton premier achat, jusqu’à 20 \$/);
      assert.match(obj.textModulesData[0].body, /10 % de rabais sur ton premier achat, jusqu’à 20 \$/);
      assert.ok(!JSON.stringify(claims).includes('514-555-0177'));
      const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${body}`), publicKey, Buffer.from(sig, 'base64url'));
      assert.equal(ok, true);
      // The public endpoint now offers the button link.
      const pub2 = (await call('GET', `/api/loyalty/${gloy.code}`, null, { cookie: '' })).body;
      assert.ok(pub2.google_wallet_url.startsWith('https://pay.google.com/gp/v/save/'));
    } finally {
      delete process.env.GOOGLE_WALLET_ISSUER_ID;
      delete process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL;
      delete process.env.GOOGLE_WALLET_PRIVATE_KEY;
    }
  });

  await t.test('public loyalty signup from website: create, existing card, validation, CORS', async () => {
    const cors = { cookie: '', Origin: 'https://stationcell.ca' };
    const created = await call('POST', '/api/loyalty/register', { name: 'Marie Tremblay', phone: '(514) 555-0133' }, cors);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.existing, false);
    assert.match(created.body.loyalty_url, /\/loyalty\/[0-9a-f]{18}$/);
    assert.deepEqual([created.body.points, created.body.points_per_reward, created.body.reward], [0, 100, 10]);
    assert.deepEqual([created.body.welcome_discount_available, created.body.welcome_discount_percent, created.body.welcome_discount_max], [true, 10, 20]);
    assert.ok(!JSON.stringify(created.body).includes('555-0133'));
    // Same phone, different formatting + matching first name: same card back.
    const again = await call('POST', '/api/loyalty/register', { name: 'Marie', phone: '+1 514-555-0133' }, cors);
    assert.equal(again.body.existing, true);
    assert.equal(again.body.code, created.body.code);
    assert.equal(again.body.welcome_discount_available, true); // still unused, not re-granted twice
    // Wrong name for that phone: refused, no card leaked.
    const wrong = await call('POST', '/api/loyalty/register', { name: 'Autre Personne', phone: '5145550133' }, cors);
    assert.equal(wrong.status, 400);
    assert.ok(!JSON.stringify(wrong.body).includes(created.body.code));
    // Email-only signup, then found again by email.
    const byEmail = await call('POST', '/api/loyalty/register', { name: 'Karim B', email: 'Karim@Example.com' }, cors);
    assert.equal(byEmail.status, 200);
    const byEmail2 = await call('POST', '/api/loyalty/register', { name: 'Karim', email: 'karim@example.com' }, cors);
    assert.equal(byEmail2.body.code, byEmail.body.code);
    assert.equal(byEmail2.body.existing, true);
    // Validation + foreign origin blocked.
    assert.equal((await call('POST', '/api/loyalty/register', { name: 'X' }, cors)).status, 400);
    assert.equal((await call('POST', '/api/loyalty/register', { name: 'X', phone: '123' }, cors)).status, 400);
    assert.equal((await call('POST', '/api/loyalty/register', { name: 'X', email: 'pas-un-courriel' }, cors)).status, 400);
    assert.equal((await call('POST', '/api/loyalty/register', { name: 'Eve', phone: '5145550100' }, { cookie: '', Origin: 'https://evil.example' })).status, 403);
  });

  await t.test('sign out ends the session', async () => {
    const saved = cookie;
    await call('POST', '/api/logout');
    cookie = saved;
    assert.equal((await call('GET', '/api/me')).status, 401);
    cookie = '';
    await call('POST', '/api/login', { email: 'o@x.com', password: 'password123' });
    assert.equal((await call('GET', '/api/me')).status, 200);
  });

  await t.test('MCP: rejects without key, works with key', async () => {
    const bad = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(bad.status, 401);
    const key = (await call('POST', '/api/api-keys', { name: 'test' })).body.key;
    // API key also works on REST
    assert.equal((await call('GET', '/api/tickets', null, { cookie: '', authorization: `Bearer ${key}` })).status, 200);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${key}`)));
    const tools = (await client.listTools()).tools.map((x) => x.name);
    for (const n of ['search', 'fetch', 'create_ticket', 'quote_repair', 'parts_reorder_list', 'book_appointment', 'record_deposit', 'log_repair_time']) assert.ok(tools.includes(n), n);
    const res = await client.callTool({ name: 'list_tickets', arguments: { open_only: false } });
    assert.ok(res.content[0].text.includes(tk.number));
    const made = await client.callTool({ name: 'create_ticket', arguments: { new_customer: { first_name: 'Bo', phone: '1' }, issue: 'battery', brand: 'Samsung' } });
    assert.ok(!made.isError, made.content[0].text);
    const err = await client.callTool({ name: 'update_ticket_status', arguments: { ticket_id: tk.id, status: 'Nope' } });
    assert.ok(err.isError);
    await client.close();
  });

  await t.test('launch review fixes', async () => {
    const mkCust = async (n) => (await call('POST', '/api/customers', { first_name: n })).body;
    // 1. open tickets are found even when many closed tickets have older due dates
    const old = await mkCust('Old');
    for (let i = 0; i < 6; i++) {
      const x = (await call('POST', '/api/tickets', { customer_id: old.id, issue: 'old', due_date: '2020-01-0' + (i + 1) })).body;
      await call('PUT', `/api/tickets/${x.id}`, { status: 'Completed' });
    }
    const fresh = (await call('POST', '/api/tickets', { customer_id: old.id, issue: 'new', due_date: '2099-01-01' })).body;
    const openList = (await call('GET', '/api/tickets?open=1&limit=3')).body;
    assert.ok(openList.some((x) => x.id === fresh.id), 'open ticket missing from limited open list');
    assert.equal((await call('GET', '/api/customers?limit=abc')).status, 200);

    // 2 + 3. excess deposit credit goes to the ticket's own customer, and can't be handed out twice by a void
    const alice = await mkCust('Alice'); const bob = await mkCust('Bob');
    const tk3 = (await call('POST', '/api/tickets', { customer_id: alice.id, issue: 'x', deposit: { amount: 100, method: 'cash' } })).body;
    await call('POST', `/api/tickets/${tk3.id}/items`, { description: 'Labor', unit_price: 60, taxable: false });
    const inv3 = (await call('POST', `/api/tickets/${tk3.id}/invoice`, { customer_id: bob.id })).body;
    assert.equal(inv3.customer_id, alice.id);
    assert.equal((await call('GET', `/api/customers/${bob.id}`)).body.store_credit, 0);
    const credit = Math.round((100 - inv3.total) * 100) / 100;
    assert.ok(credit > 0);
    assert.equal((await call('GET', `/api/customers/${alice.id}`)).body.store_credit, credit);
    const spend = (await call('POST', '/api/invoices', { customer_id: alice.id, lines: [{ description: 'Case', unit_price: credit, taxable: false }], payments: [{ method: 'store_credit' }] })).body;
    assert.equal(spend.status, 'paid');
    const v = await call('POST', `/api/invoices/${inv3.id}/void`);
    assert.equal(v.status, 400, 'void must be blocked while the credit it created is spent');
    assert.equal((await call('GET', `/api/customers/${alice.id}`)).body.store_credit, 0);

    // 4. clients can't mark their own lines as ticket parts (skipping stock) or sell negative quantities
    const item = (await call('POST', '/api/items', { name: 'Charger', kind: 'product', price: 25, cost: 6, stock: 10 })).body;
    await call('POST', '/api/invoices', { lines: [{ item_id: item.id, qty: 3, from_ticket: true }] });
    assert.equal((await call('GET', `/api/items/${item.id}`)).body.stock, 7);
    assert.equal((await call('POST', '/api/invoices', { lines: [{ item_id: item.id, qty: -5, from_ticket: true }] })).status, 400);

    // 8. bad input gets a clear 400, not a server error
    assert.equal((await call('POST', '/api/appointments', { customer_id: 999999, starts_at: '2030-01-01T10:00' })).status, 400);
    assert.equal((await call('POST', '/api/stock-count', {})).status, 400);
    await call('POST', '/api/items', { name: 'A', sku: 'DUPE-1' });
    assert.equal((await call('POST', '/api/items', { name: 'B', sku: 'DUPE-1' })).status, 400);
    const imp = await call('POST', '/api/items/import', { items: [{ name: 'C', sku: 'NEW-1' }, { name: 'D', sku: 'DUPE-1' }] });
    assert.equal(imp.status, 400);
    assert.ok(!(await call('GET', '/api/items?q=NEW-1')).body.some((x) => x.sku === 'NEW-1'), 'import must be all-or-nothing');

    // 5. device passcodes never reach the AI assistant
    const pc = (await call('POST', '/api/tickets', { customer_id: alice.id, issue: 'screen', passcode: '482916' })).body;
    const key = (await call('POST', '/api/api-keys', { name: 'pc' })).body.key;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${key}`)));
    for (const [name, args] of [['get_ticket', { ticket: pc.number }], ['fetch', { id: `ticket:${pc.id}` }], ['list_tickets', {}]]) {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!JSON.stringify(r).includes('482916'), `${name} leaked the passcode`);
    }
    await client.close();
  });

  await t.test('public website booking: POST /book', async () => {
    const site = { origin: 'https://stationcell.ca' };
    const book = (body, headers = site) => call('POST', '/api/book', body, headers);
    // CORS preflight from the website is answered; other origins are refused.
    const pre = await fetch(base + '/api/book', { method: 'OPTIONS', headers: { Origin: 'https://stationcell.ca', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), 'https://stationcell.ca');
    const preBad = await fetch(base + '/api/book', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(preBad.status, 403);
    // A valid booking lands in the planner with source 'web'.
    const ok = await book({ name: 'Web Client', phone: '514-555-0111', starts_at: '2030-06-15T10:00', title: 'iPhone 13 — Écran de base', notes: 'Courriel : web@example.com' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.source, 'web');
    assert.equal(ok.body.starts_at, '2030-06-15T10:00');
    assert.equal(ok.body.minutes, 30);
    assert.ok(ok.body.id);
    const day = (await call('GET', '/api/appointments?from=2030-06-15&to=2030-06-15')).body;
    assert.ok(day.some((a) => a.id === ok.body.id), 'the booking must show in the planner');
    // The answer carries the website origin so the browser can read it.
    const raw = await fetch(base + '/api/book', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://stationcell.ca' }, body: JSON.stringify({ name: 'Web Client', phone: '514-555-0112', starts_at: '2030-06-15T11:00', title: 'iPhone 13 — Batterie' }) });
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get('access-control-allow-origin'), 'https://stationcell.ca');
    // Invalid input is rejected, not stored.
    for (const bad of [
      { phone: '514-555-0111', starts_at: '2030-06-15T14:30', title: 'iPhone 13 — Écran' },
      { name: 'Web Client', starts_at: '2030-06-15T14:30', title: 'iPhone 13 — Écran' },
      { name: 'Web Client', phone: '514-555-0111', starts_at: '2030-06-15T14:30' },
      { name: 'Web Client', phone: '514-555-0111', starts_at: '2020-01-01T14:30', title: 'iPhone 13 — Écran' },
      { name: 'Web Client', phone: '514-555-0111', starts_at: '2030-06-15T09:30', title: 'iPhone 13 — Écran' },
      { name: 'Web Client', phone: '514-555-0111', starts_at: '2030-06-15T19:00', title: 'iPhone 13 — Écran' },
    ]) assert.equal((await book(bad)).status, 400, JSON.stringify(bad));
    // 5 bookings per IP per hour: 3 more valid ones fill the quota, the 6th is refused.
    for (const time of ['14:30', '16:00', '18:30']) {
      const r = await book({ name: 'Web Client', phone: '514-555-0111', starts_at: `2030-06-15T${time}`, title: 'iPhone 13 — Écran' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    assert.equal((await book({ name: 'Web Client', phone: '514-555-0111', starts_at: '2030-06-16T10:00', title: 'iPhone 13 — Écran' })).status, 429);
  });

  await t.test('reports break inventory value down by category', async () => {
    await call('POST', '/api/items', { name: 'Cat case', category: 'CatTest', cost: 10, price: 20, stock: 4 });
    await call('POST', '/api/items', { name: 'Cat cable', category: 'cattest', cost: 5, price: 15, stock: 2 });
    await call('POST', '/api/items', { name: 'Cat other', category: 'CatTestB', cost: 100, price: 150, stock: 1 });
    const rep = (await call('GET', '/api/reports')).body;
    // 'CatTest' and 'cattest' are the same category (case ignored).
    const a = rep.inventory_by_category.find((x) => x.category.toLowerCase() === 'cattest');
    assert.deepEqual({ items: a.items, units: a.units, value: a.value }, { items: 2, units: 6, value: 50 });
    const b = rep.inventory_by_category.find((x) => x.category === 'CatTestB');
    assert.deepEqual({ items: b.items, units: b.units, value: b.value }, { items: 1, units: 1, value: 100 });
    const sum = rep.inventory_by_category.reduce((s, x) => s + x.value, 0);
    assert.ok(Math.abs(sum - rep.inventory_value) < 0.01, 'category values add up to the total');
  });

  await t.test('inventory list is grouped by category with selectable category buttons', async () => {
    // The inventory page used to mix every category in one flat list. It now
    // renders one header row per category (items, units, cost value), POS
    // sections first in their configured order, uncategorized last, plus a
    // row of category buttons (All + one per category, with counts) that
    // filter the list to a single category.
    const appJs = await (await fetch(base + '/app.js')).text();
    assert.ok(appJs.includes('class="group-head"'), 'inventory must render a header row per category');
    assert.ok(appJs.includes('sectionOrder'), 'category groups must follow the POS section order');
    assert.ok(appJs.includes("'Uncategorized'"), 'items without a category get their own last group');
    assert.ok(appJs.includes('id="cats"'), 'inventory must render a category button row');
    assert.ok(appJs.includes('data-cat'), 'category buttons must carry their category');
    assert.ok(appJs.includes("btn(null, 'All'"), 'an All button must reset the category filter');
    assert.ok(appJs.includes('cat === null || normCat(i.category) === cat'), 'clicking a category button must filter the list to that category');
    assert.ok(appJs.includes('aria-pressed'), 'the active category button must be marked');
    const appCss = await (await fetch(base + '/app.css')).text();
    assert.ok(appCss.includes('tr.group-head'), 'group header rows must be styled');
  });

  await t.test('customer notifications are bilingual and phones normalize to E.164', async () => {
    const { message, normalizePhone } = require('../src/notify');
    const s = { store_name: 'StationCell', store_phone: '514-347-1878', public_url: 'https://openrepairpos.stationcell.workers.dev' };
    const tkt = { brand: 'Apple', model: 'iPhone 16', status: 'Waiting for parts', number: 'T-1010', tracking_code: 'abc123' };
    const { body } = message(tkt, s);
    assert.ok(body.includes('On attend les pièces pour votre Apple iPhone 16'), body);
    assert.ok(body.includes("We're waiting on parts for your Apple iPhone 16"), body);
    assert.ok(body.includes('Suivi/Track : https://openrepairpos.stationcell.workers.dev/track/abc123'), body);
    const ready = message({ ...tkt, status: 'Ready for pickup' }, s).body;
    assert.ok(ready.includes('prêt à ramasser') && ready.includes('ready for pickup'), ready);
    assert.equal(normalizePhone('514-555-0111'), '+15145550111');
    assert.equal(normalizePhone('(514) 555-0111'), '+15145550111');
    assert.equal(normalizePhone('1 514 555 0111'), '+15145550111');
    assert.equal(normalizePhone('+33 6 12 34 56 78'), '+33612345678');
    assert.equal(normalizePhone(''), null);
  });
});
