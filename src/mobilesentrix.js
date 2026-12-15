// MobileSentrix supplier connection (optional, shop-configured only).
// OAuth 1.0a signed REST calls: catalog search, cart add, order import.
// Credentials are entered by an admin in Settings, encrypted at rest in kv,
// and never returned to the client. Stock changes only via PO receiving.
const crypto = require('node:crypto');
const { all, get, run, kvGet, kvSet } = require('./db');
const S = require('./services');

const KV_KEY = 'mobilesentrix_credentials';
const BASES = { ca: 'https://www.mobilesentrix.ca', us: 'https://www.mobilesentrix.com' };

function encKey() {
  const secret = process.env.SESSION_SECRET || kvGet('session_secret');
  if (!secret) throw new S.AppError('Server secret is not ready yet; sign in once, then try again', 500);
  return crypto.createHash('sha256').update('mobilesentrix:' + secret).digest();
}
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}
function decrypt(text) {
  const [v, iv, tag, data] = String(text || '').split('.');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8'));
  } catch { return null; }
}
function credentials() {
  // Worker secrets win when present; otherwise the encrypted Settings values.
  const env = {
    region: process.env.MOBILESENTRIX_REGION || 'ca',
    consumer_key: process.env.MOBILESENTRIX_CONSUMER_KEY || '',
    consumer_secret: process.env.MOBILESENTRIX_CONSUMER_SECRET || '',
    access_token: process.env.MOBILESENTRIX_ACCESS_TOKEN || '',
    access_token_secret: process.env.MOBILESENTRIX_ACCESS_TOKEN_SECRET || '',
  };
  if (env.consumer_key && env.consumer_secret && env.access_token && env.access_token_secret) return { ...env, source: 'env' };
  const saved = decrypt(kvGet(KV_KEY));
  return saved?.consumer_key ? { ...saved, source: 'settings' } : null;
}
function status() {
  const c = credentials();
  return { connected: !!c, region: c?.region || 'ca', source: c?.source || null };
}
function saveCredentials(body = {}) {
  const region = BASES[body.region] ? body.region : 'ca';
  const fields = ['consumer_key', 'consumer_secret', 'access_token', 'access_token_secret'];
  const cur = decrypt(kvGet(KV_KEY)) || {};
  const next = { region };
  for (const f of fields) next[f] = String(body[f] || '').trim() || cur[f] || '';
  if (fields.some((f) => !next[f])) throw new S.AppError('All four MobileSentrix API values are required (consumer key/secret and access token/secret)');
  kvSet(KV_KEY, encrypt(next));
  return status();
}
function disconnect() { run('DELETE FROM kv WHERE key = ?', KV_KEY); return status(); }

const pct = (s) => encodeURIComponent(s).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function oauthHeader(method, url, creds, extra = {}) {
  const params = {
    oauth_consumer_key: creds.consumer_key,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: creds.access_token,
    oauth_version: '1.0',
    ...extra,
  };
  const allParams = { ...Object.fromEntries(url.searchParams), ...params };
  const normalized = Object.keys(allParams).sort().map((k) => `${pct(k)}=${pct(allParams[k])}`).join('&');
  const base = [method.toUpperCase(), pct(url.origin + url.pathname), pct(normalized)].join('&');
  const key = `${pct(creds.consumer_secret)}&${pct(creds.access_token_secret)}`;
  params.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
  return 'OAuth ' + Object.entries(params).sort().map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(', ');
}

async function api(method, path, { query = {}, body } = {}) {
  const creds = credentials();
  if (!creds) throw new S.AppError('MobileSentrix is not connected. An admin can connect it in Settings → Suppliers.', 400);
  // Test hook only: a local mock server. Real traffic always goes to MobileSentrix.
  const override = process.env.MOBILESENTRIX_API_BASE || '';
  const base = /^https:\/\/(www\.)?mobilesentrix\.(ca|com)$/.test(override) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override)
    ? override : (BASES[creds.region] || BASES.ca);
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(query)) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  const form = body ? new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])) : null;
  const extra = form ? Object.fromEntries(form) : {};
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: oauthHeader(method, url, creds, extra), Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? form.toString() : undefined,
    });
  } catch { throw new S.AppError('Could not reach MobileSentrix. Check the connection and try again.', 502); }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new S.AppError(`MobileSentrix refused the request (${res.status}). Check the API credentials and account approval.`, 502);
  return data;
}

const asArray = (d) => Array.isArray(d) ? d : (d?.items || d?.products || d?.data || d?.results || (d && typeof d === 'object' ? Object.values(d).filter((x) => x && typeof x === 'object') : []));
const pick = (o, keys) => { for (const k of keys) if (o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== '') return o[k]; return ''; };
function normalizeProduct(p) {
  const stockRaw = pick(p, ['stock', 'qty', 'quantity', 'inventory', 'stock_qty', 'available_qty']);
  const inStock = pick(p, ['is_in_stock', 'in_stock', 'availability', 'stock_status']);
  return {
    supplier: 'MobileSentrix',
    product_id: String(pick(p, ['entity_id', 'product_id', 'id'])),
    sku: String(pick(p, ['sku', 'supplier_sku', 'item_sku'])),
    name: String(pick(p, ['name', 'title', 'product_name'])),
    price: Math.max(0, Number(pick(p, ['price', 'final_price', 'special_price', 'cost', 'unit_price'])) || 0),
    stock: stockRaw === '' ? null : Number(stockRaw),
    in_stock: typeof inStock === 'boolean' ? inStock : /in stock|available|1|true/i.test(String(inStock)),
    url: String(pick(p, ['url', 'product_url', 'link'])),
  };
}

async function search({ q = '', limit = 20 } = {}) {
  const query = String(q || '').trim();
  if (query.length < 2) throw new S.AppError('Type at least 2 characters to search MobileSentrix');
  const data = await api('GET', '/api/rest/products', { query: { q: query, search: query, limit: Math.min(Math.max(Number(limit) || 20, 1), 50), page: 1 } });
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return asArray(data).map(normalizeProduct)
    .filter((p) => p.sku || p.product_id)
    .filter((p) => { const hay = `${p.name} ${p.sku}`.toLowerCase(); return words.every((w) => hay.includes(w)) || hay.includes(query.toLowerCase()); })
    .slice(0, 50);
}

async function addToCart({ product_id = '', sku = '', qty = 1 } = {}) {
  const n = Math.trunc(Number(qty) || 0);
  if (n <= 0) throw new S.AppError('Quantity must be greater than zero');
  if (!product_id && !sku) throw new S.AppError('Choose a MobileSentrix product first');
  const body = { qty: n };
  if (product_id) body.product_id = String(product_id);
  if (sku) body.sku = String(sku);
  await api('POST', '/api/rest/cart', { body });
  return { ok: true, qty: n, cart_url: (BASES[credentials()?.region] || BASES.ca) + '/checkout/cart/' };
}

function orderLines(order, itemsData) {
  const raw = asArray(itemsData).length ? asArray(itemsData) : asArray(order?.items || order?.order_items || order?.lines);
  return raw.map((l) => ({
    sku: String(pick(l, ['sku', 'supplier_sku', 'item_sku', 'product_sku'])),
    name: String(pick(l, ['name', 'title', 'product_name'])) || String(pick(l, ['sku'])),
    qty: Math.max(0, Number(pick(l, ['qty_ordered', 'qty', 'quantity', 'ordered_qty'])) || 0),
    unit_cost: Math.max(0, Number(pick(l, ['price', 'unit_price', 'base_price', 'cost'])) || 0),
  })).filter((l) => l.sku && l.qty > 0);
}

async function importOrder({ order_id } = {}, actor) {
  const id = String(order_id || '').trim();
  if (!/^\d+$/.test(id)) throw new S.AppError('Enter the numeric MobileSentrix order ID');
  const marker = `MobileSentrix order ${id}`;
  const existing = get("SELECT id FROM purchase_orders WHERE supplier = 'MobileSentrix' AND notes LIKE ?", `%${marker}%`);
  if (existing) return { ...S.getPO(existing.id), already_imported: true };
  const order = await api('GET', `/api/rest/orders/${id}`);
  let itemsData = null;
  try { itemsData = await api('GET', `/api/rest/orders/${id}/items`); } catch { /* some accounts embed items in the order */ }
  const lines = orderLines(order, itemsData);
  if (!lines.length) throw new S.AppError('No order lines were returned for that MobileSentrix order');
  const poLines = lines.map((l) => {
    let item = get("SELECT * FROM items WHERE supplier = 'MobileSentrix' AND supplier_sku = ? AND active = 1", l.sku);
    if (!item) item = S.saveItem({ name: l.name, category: 'Réparation', kind: 'part', cost: l.unit_cost, price: 0, supplier: 'MobileSentrix', supplier_sku: l.sku, sku: 'MS-' + l.sku }, null, actor);
    return { item_id: item.id, qty: l.qty, unit_cost: l.unit_cost };
  });
  const po = S.createPO({ supplier: 'MobileSentrix', notes: marker, lines: poLines });
  return S.setPOStatus(po.id, 'ordered'); // ordered only: stock moves when received
}

module.exports = { status, saveCredentials, disconnect, search, addToCart, importOrder, normalizeProduct };
