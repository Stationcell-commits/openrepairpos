/* OpenRepairPOS web app — plain JavaScript, no build step. Edit and reload. */
'use strict';

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let S = {}; // settings
let ME = null;
const money = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: S.currency || 'USD' }).format(Number(n) || 0);
const dt = (s) => (s ? new Date(s.includes('T') || s.endsWith('Z') ? s : s.replace(' ', 'T') + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const d = (s) => (s ? new Date(s.length === 10 ? s + 'T12:00' : s.replace(' ', 'T') + (s.includes('T') ? '' : 'Z')).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
// Local calendar date (YYYY-MM-DD) in the browser's time zone, optionally offset by days.
const localDate = (d = new Date(), addDays = 0) => { const x = new Date(d); x.setDate(x.getDate() + addDays); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const today = () => localDate();
const isRole = (r) => ({ tech: 1, manager: 2, admin: 3 }[ME?.role] >= { tech: 1, manager: 2, admin: 3 }[r]);

async function api(method, url, body) {
  const r = await fetch('/api' + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.startsWith('/login') && !url.startsWith('/setup')) { ME = null; boot(); throw new Error('Signed out'); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}
const GET = (u) => api('GET', u);
const POST = (u, b = {}) => api('POST', u, b);
const PUT = (u, b = {}) => api('PUT', u, b);
const DEL = (u) => api('DELETE', u);

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), err ? 5000 : 2200);
}
function form(el) {
  const o = {};
  for (const i of $$('[name]', el)) {
    if (i.type === 'checkbox') o[i.name] = i.checked;
    else if (i.type === 'number') o[i.name] = i.value === '' ? null : Number(i.value);
    else o[i.name] = i.value;
  }
  return o;
}
// Run an async action from a button/form with error toast.
const act = (fn) => async (e) => {
  e?.preventDefault?.();
  const b = e?.submitter || (e?.currentTarget?.tagName === 'BUTTON' ? e.currentTarget : null);
  if (b) b.disabled = true;
  try { await fn(e); } catch (err) { if (err.message !== 'Signed out') toast(err.message, true); } finally { if (b) b.disabled = false; }
};
function modal(html, { wide } = {}) {
  const m = $('#modal');
  m.innerHTML = `<div class="card ${wide ? 'wide' : ''}">${html}</div>`;
  m.hidden = false;
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  $('[autofocus]', m)?.focus();
  return m.firstElementChild;
}
const closeModal = () => { $('#modal').hidden = true; $('#modal').innerHTML = ''; };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  if (a.dataset.action === 'close-modal') closeModal();
  if (a.dataset.action === 'menu') $('#side')?.classList.toggle('open');
});
const field = (label, input) => `<div class="field"><label>${esc(label)}</label>${input}</div>`;
const inp = (name, value = '', attrs = '') => `<input name="${name}" value="${esc(value)}" ${attrs}>`;
const sel = (name, opts, value) => `<select name="${name}">${opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
const dur = (min) => { const m = Math.round(min || 0); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const repairTypeSel = (value = '') => sel('repair_type', [['', '— choose —'], ...(S.repair_types || []).map((x) => [x, x]), ...(value && !(S.repair_types || []).includes(value) ? [[value, value]] : [])], value);
const customInputs = (values = {}) => (S.ticket_custom_fields || []).map((k, i) => field(k, `<input data-custom="${esc(k)}" value="${esc(values[k] || '')}">`)).join('');
const readCustom = (root) => Object.fromEntries($$('[data-custom]', root).map((x) => [x.dataset.custom, x.value.trim()]).filter(([, v]) => v));
const PAY_METHODS = [['cash', 'Cash'], ['card', 'Card'], ['transfer', 'Bank transfer'], ['other', 'Other']];
function statusPill(s) {
  const map = { 'Ready for pickup': 'ok', Completed: 'ok', Cancelled: '', 'Waiting for parts': 'warn', 'Waiting for approval': 'warn', New: 'brand', paid: 'ok', partial: 'warn', unpaid: 'bad', void: '', draft: '', ordered: 'warn', received: 'ok' };
  return `<span class="pill ${map[s] ?? ''}">${esc(s)}</span>`;
}
function printHTML(html, cls = '') {
  let p = document.getElementById('print-area');
  if (!p) { p = document.createElement('div'); p.id = 'print-area'; document.body.appendChild(p); }
  p.className = cls; p.innerHTML = html;
  // Thermal printers need the page itself to be roll-sized: without an
  // @page size the browser lays out a full Letter page and the driver
  // shrinks it onto the roll, so the text comes out tiny.
  const sizes = { receipt: '80mm auto', label: '62mm auto' };
  let ps = document.getElementById('print-page-size');
  if (sizes[cls]) {
    if (!ps) { ps = document.createElement('style'); ps.id = 'print-page-size'; document.head.appendChild(ps); }
    ps.textContent = `@media print { @page { size: ${sizes[cls]}; margin: 0; } }`;
  } else if (ps) { ps.remove(); }
  // Wait for any images (e.g. the receipt logo) to load so they are not
  // blank in the printout, then print. Fall back after 2s.
  const imgs = [...p.querySelectorAll('img')].filter((im) => !im.complete);
  const go = () => setTimeout(() => window.print(), 50);
  if (!imgs.length) return go();
  let done = false;
  const finish = () => { if (!done) { done = true; go(); } };
  imgs.forEach((im) => { im.addEventListener('load', finish); im.addEventListener('error', finish); });
  setTimeout(finish, 2000);
}

// ------------------------------------------------------------------ boot & auth
async function boot() {
  const st = await fetch('/api/status').then((r) => r.json());
  if (st.setup_required) return renderSetup(st);
  try { ME = await fetch('/api/me').then((r) => (r.ok ? r.json() : null)); } catch { ME = null; }
  if (!ME) return renderLogin(st.store_name);
  S = await GET('/settings');
  route();
}
function renderSetup(st = {}) {
  $('#app').innerHTML = `<div class="auth"><form class="card" id="f">
    <h1>Welcome to OpenRepairPOS</h1><p class="muted">Create the owner account for your shop.</p>
    ${field('Shop name', inp('store_name', '', 'required autofocus'))}
    ${field('Your name', inp('name', '', 'required'))}
    ${field('Email', inp('email', '', 'type="email" required'))}
    ${field('Password (8+ characters)', inp('password', '', 'type="password" minlength="8" required'))}
    ${st.setup_code_required ? field('Setup code (from your installer)', inp('setup_code', '', 'required autocomplete="off"')) : ''}
    <label class="check" style="margin-bottom:14px"><input type="checkbox" name="sample_data"> Add sample tickets, parts and prices so I can try it out</label>
    <button class="btn primary" style="width:100%;justify-content:center">Create my shop</button>
    <p class="small muted" style="margin-bottom:0">Next: set your tax rate and store details in Settings. Everything else works right away.</p></form></div>`;
  $('#f').onsubmit = act(async (e) => { await POST('/setup', { ...form(e.target), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }); boot(); });
}
function renderLogin(name) {
  $('#app').innerHTML = `<div class="auth"><form class="card" id="f">
    <h1>${esc(name || 'OpenRepairPOS')}</h1><p class="muted">Sign in to continue.</p>
    ${field('Email', inp('email', '', 'type="email" required autofocus'))}
    ${field('Password', inp('password', '', 'type="password" required'))}
    <button class="btn primary">Sign in</button></form></div>`;
  $('#f').onsubmit = act(async (e) => { await POST('/login', form(e.target)); boot(); });
}

// ------------------------------------------------------------------ router & layout
const NAV = [
  ['#/', 'Dashboard', 'tech'], ['#/tickets', 'Tickets', 'tech'], ['#/pos', 'Point of Sale', 'tech'], ['#/customers', 'Customers', 'tech'],
  ['#/invoices', 'Invoices', 'tech'], ['#/appointments', 'Appointments', 'tech'], ['#/inventory', 'Inventory', 'tech'],
  ['#/prices', 'Repair Prices', 'tech'], ['#/purchase-orders', 'Purchase Orders', 'manager'], ['#/reports', 'Reports', 'manager'], ['#/settings', 'Settings', 'admin'],
];
const ROUTES = [
  [/^\/$/, pageDashboard], [/^\/tickets$/, pageTickets], [/^\/tickets\/new$/, pageNewTicket], [/^\/tickets\/(\d+)$/, pageTicket],
  [/^\/customers$/, pageCustomers], [/^\/customers\/(\d+)$/, pageCustomer], [/^\/inventory$/, pageInventory], [/^\/inventory\/(\d+)$/, pageItem],
  [/^\/prices$/, pagePrices], [/^\/pos$/, pagePOS], [/^\/invoices$/, pageInvoices], [/^\/invoices\/(\d+)$/, pageInvoice],
  [/^\/purchase-orders$/, pagePOs], [/^\/purchase-orders\/(\d+)$/, pagePO], [/^\/appointments$/, pageAppointments],
  [/^\/reports$/, pageReports], [/^\/settings(?:\/(\w+))?$/, pageSettings],
];
window.addEventListener('hashchange', () => ME && route());
function shell() {
  if ($('#main')) return $('#main');
  $('#app').innerHTML = `<div class="shell">
    <aside class="side" id="side"><div class="logo"><i></i>${esc(S.store_name)}</div>
      <nav>${NAV.filter((n) => isRole(n[2])).map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}</nav>
      <div class="foot"><div><b>${esc(ME.name)}</b> · ${esc(ME.role)}</div>
        <div class="row" style="margin-top:6px"><button class="btn sm" id="clock">${ME.clocked_in ? 'Clock out' : 'Clock in'}</button><a href="#" id="logout">Sign out</a></div>
        <div style="margin-top:10px"><a href="https://openrepairpos.com" target="_blank" rel="noopener">OpenRepairPOS</a> · free & open source${S.p4c_enabled ? '<br>Parts by <a href="https://parts4cells.com" target="_blank" rel="noopener">Parts4Cells</a>' : ''}</div></div>
    </aside><main id="main"></main></div>`;
  drawTimerBadge();
  $('#logout').onclick = act(async () => { await POST('/logout'); ME = null; boot(); });
  $('#clock').onclick = act(async (e) => { const r = await POST('/clock/' + (ME.clocked_in ? 'out' : 'in')); ME.clocked_in = r.clocked_in; $('#clock').textContent = r.clocked_in ? 'Clock out' : 'Clock in'; toast(r.clocked_in ? 'Clocked in' : 'Clocked out'); });
  return $('#main');
}
function refreshLogo() { const l = $('.logo'); if (l) l.innerHTML = `<i></i>${esc(S.store_name)}`; document.title = `${S.store_name} · OpenRepairPOS`; }
function drawTimerBadge() {
  let b = $('#timer-badge');
  if (!b) { b = document.createElement('a'); b.id = 'timer-badge'; b.className = 'pill ok'; b.style.cssText = 'display:block;margin:10px 10px 0;text-align:center'; $('.side nav')?.after(b); }
  const r = ME.running_timer;
  b.hidden = !r;
  if (r) { b.href = '#/tickets/' + r.ticket_id; b.textContent = `⏱ Timer running · ${r.number}`; }
}
async function route() {
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
  const need = [[/^\/settings/, 'admin'], [/^\/reports/, 'manager'], [/^\/purchase-orders/, 'manager']].find(([re]) => re.test(path))?.[1];
  const main = shell();
  $('#side').classList.remove('open');
  $$('.side nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + (path.match(/^\/[\w-]*/)?.[0] || '/')));
  if (need && !isRole(need)) { main.innerHTML = pageTop('No access') + `<div class="card empty">This page needs the ${need} role. Ask your shop owner if you need access.</div>`; return; }
  for (const [re, fn] of ROUTES) {
    const m = path.match(re);
    if (m) {
      main.innerHTML = '<div class="muted">Loading…</div>';
      try { await fn(main, ...m.slice(1)); } catch (e) { if (e.message !== 'Signed out') main.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
      return;
    }
  }
  main.innerHTML = '<div class="card empty">Page not found</div>';
}
const pageTop = (title, actions = '') => `<div class="top"><div class="row"><button class="btn sm menu-btn" data-action="menu" aria-label="Menu">☰</button><h1>${title}</h1></div><div class="actions">${actions}</div></div>`;

// ------------------------------------------------------------------ dashboard
async function pageDashboard(el) {
  const x = await GET('/dashboard');
  el.innerHTML = pageTop('Dashboard', `<a class="btn primary" href="#/tickets/new">+ New ticket</a><a class="btn" href="#/pos">New sale</a>`) + `
  <div class="grid g4">
    <div class="card stat"><div class="n">${x.open_tickets}</div><div class="l">Open tickets</div></div>
    <div class="card stat ${x.overdue ? 'alert' : ''}"><div class="n">${x.overdue}</div><div class="l">Overdue</div></div>
    <div class="card stat"><div class="n">${x.ready_for_pickup}</div><div class="l">Ready for pickup</div></div>
    <div class="card stat"><div class="n">${money(x.today_revenue)}</div><div class="l">Sales today</div></div>
  </div>
  <div class="split" style="margin-top:14px">
    <div class="card"><h2>Open repairs</h2>${ticketTable(x.recent)}<div style="margin-top:8px"><a href="#/tickets">All tickets →</a></div></div>
    <div class="grid">
      <div class="card"><h2>Today's appointments</h2>${x.today_appointments.length ? x.today_appointments.map((a) => `<div class="note"><b>${esc(a.starts_at.slice(11, 16))}</b> ${esc(a.title)}<div class="small muted">${esc(a.customer_name || '')} ${esc(a.customer_phone || '')}</div></div>`).join('') : '<div class="muted">None booked.</div>'}</div>
      <div class="card ${x.low_stock.length && S.p4c_enabled && isRole('manager') ? 'p4c' : ''}"><h2>Low stock (${x.low_stock.length})</h2>
        ${x.low_stock.slice(0, 6).map((i) => `<div class="row" style="justify-content:space-between"><span>${esc(i.name)}</span><span class="pill bad">${i.stock} left</span></div>`).join('') || '<div class="muted">All good.</div>'}
        ${x.low_stock.length && S.p4c_enabled && isRole('manager') ? `<div style="margin-top:10px"><a class="btn sm primary" href="#/purchase-orders">Reorder from Parts4Cells</a></div>` : ''}</div>
      <div class="card"><h2>By status</h2>${x.by_status.map((s) => `<div class="row" style="justify-content:space-between;margin:4px 0">${statusPill(s.status)}<b>${s.n}</b></div>`).join('') || '<div class="muted">No open tickets.</div>'}</div>
    </div>
  </div>`;
  bindRows(el);
}
function ticketTable(rows) {
  if (!rows.length) return '<div class="empty">No tickets.</div>';
  return `<div class="table-wrap"><table><tr><th>Ticket</th><th>Customer</th><th>Device</th><th>Status</th><th>Due</th><th>Tech</th></tr>
    ${rows.map((t) => `<tr class="click ${t.overdue ? 'overdue' : ''}" data-href="#/tickets/${t.id}"><td class="mono">${esc(t.number)}</td><td>${esc(t.customer_name)}<div class="small muted">${esc(t.customer_phone)}</div></td>
      <td>${esc([t.brand, t.model].join(' ').trim() || t.device_type)}<div class="small muted">${esc((t.issue || '').slice(0, 60))}</div></td><td>${statusPill(t.status)}</td>
      <td>${t.overdue ? `<span class="pill bad">${d(t.due_date)}</span>` : d(t.due_date)}</td><td>${esc(t.assigned_name || '')}</td></tr>`).join('')}</table></div>`;
}
const bindRows = (el) => $$('tr[data-href]', el).forEach((tr) => (tr.onclick = () => (location.hash = tr.dataset.href)));

// ------------------------------------------------------------------ tickets
async function pageTickets(el) {
  const view = localStorage.getItem('orp_ticket_view') || 'list';
  const users = await GET('/users');
  el.innerHTML = pageTop('Repair tickets', `<a class="btn primary" href="#/tickets/new">+ New ticket</a>`) + `
    <div class="card" style="margin-bottom:14px"><form class="row" id="flt">
      <input class="grow" name="q" placeholder="Search number, customer, phone, IMEI, device…" autofocus>
      ${sel('status', [['', 'All statuses'], ...S.ticket_statuses], '')}
      ${sel('assigned_to', [['', 'All techs'], ...users.map((u) => [u.id, u.name])], '')}
      <label class="check"><input type="checkbox" name="open" checked> Open only</label>
      <span class="row"><button type="button" class="btn sm ${view === 'list' ? 'primary' : ''}" data-v="list">List</button><button type="button" class="btn sm ${view === 'kanban' ? 'primary' : ''}" data-v="kanban">Board</button></span>
    </form></div><div id="res"></div>`;
  const load = async () => {
    const f = form($('#flt'));
    const qs = new URLSearchParams({ q: f.q, status: f.status, open: f.open ? '1' : '' });
    if (f.assigned_to) qs.set('assigned_to', f.assigned_to);
    const rows = await GET('/tickets?' + qs);
    const v = localStorage.getItem('orp_ticket_view') || 'list';
    $('#res').innerHTML = v === 'kanban' ? kanban(rows) : `<div class="card">${ticketTable(rows)}</div>`;
    bindRows(el);
    if (v === 'kanban') bindKanban(load);
  };
  let t; $('#flt').oninput = () => { clearTimeout(t); t = setTimeout(load, 200); };
  $('#flt').onsubmit = (e) => e.preventDefault();
  $$('[data-v]', el).forEach((b) => (b.onclick = () => { localStorage.setItem('orp_ticket_view', b.dataset.v); $$('[data-v]', el).forEach((x) => x.classList.toggle('primary', x === b)); load(); }));
  load();
}
function kanban(rows) {
  const statuses = S.ticket_statuses.filter((s) => !S.closed_statuses.includes(s) || rows.some((r) => r.status === s));
  return `<div class="kanban">${statuses.map((s) => { const list = rows.filter((r) => r.status === s); return `<div class="lane" data-status="${esc(s)}"><h3><span>${esc(s)}</span><span>${list.length}</span></h3>
    ${list.map((t) => `<div class="kcard ${t.overdue ? 'overdue' : ''}" draggable="true" data-id="${t.id}"><div class="row" style="justify-content:space-between"><a class="mono" href="#/tickets/${t.id}">${esc(t.number)}</a><span class="small muted">${d(t.due_date)}</span></div>
      <div><b>${esc([t.brand, t.model].join(' ').trim())}</b></div><div class="small muted">${esc(t.customer_name)} · ${esc((t.issue || '').slice(0, 40))}</div></div>`).join('')}</div>`; }).join('')}</div>`;
}
function bindKanban(reload) {
  $$('.kcard').forEach((c) => (c.ondragstart = (e) => e.dataTransfer.setData('text', c.dataset.id)));
  $$('.lane').forEach((l) => {
    l.ondragover = (e) => { e.preventDefault(); l.classList.add('drop'); };
    l.ondragleave = () => l.classList.remove('drop');
    l.ondrop = act(async (e) => { e.preventDefault(); l.classList.remove('drop'); await PUT('/tickets/' + e.dataTransfer.getData('text'), { status: l.dataset.status }); toast('Status updated'); reload(); });
  });
}

function customerPicker(container, onPick) {
  container.innerHTML = `<div class="row"><input class="grow" id="cq" placeholder="Search customer by name or phone…" autocomplete="off"><button type="button" class="btn" id="cnew">+ New customer</button></div><div id="cres"></div>`;
  let t;
  $('#cq', container).oninput = (e) => { clearTimeout(t); t = setTimeout(async () => {
    const q = e.target.value.trim(); if (!q) return ($('#cres', container).innerHTML = '');
    const rows = await GET('/customers?q=' + encodeURIComponent(q));
    $('#cres', container).innerHTML = rows.length ? `<table>${rows.slice(0, 8).map((c) => `<tr class="click" data-id="${c.id}"><td>${esc(c.first_name)} ${esc(c.last_name)}</td><td>${esc(c.phone)}</td><td class="muted">${esc(c.email)}</td></tr>`).join('')}</table>` : '<div class="muted small" style="padding:8px">No match — create a new customer.</div>';
    $$('tr[data-id]', container).forEach((tr) => (tr.onclick = () => onPick(rows.find((c) => c.id == tr.dataset.id))));
  }, 200); };
  $('#cnew', container).onclick = () => editCustomer(null, onPick, $('#cq', container).value);
}
function editCustomer(c, done, prefill = '') {
  const isPhone = /^[\d\s()+-]+$/.test(prefill);
  const m = modal(`<h2>${c ? 'Edit' : 'New'} customer</h2><form id="cf"><div class="grid g2">
    ${field('First name', inp('first_name', c?.first_name || (!isPhone ? prefill.split(' ')[0] : ''), 'required autofocus'))}${field('Last name', inp('last_name', c?.last_name || (!isPhone ? prefill.split(' ').slice(1).join(' ') : '')))}
    ${field('Phone', inp('phone', c?.phone || (isPhone ? prefill : ''), 'type="tel"'))}${field('Email', inp('email', c?.email, 'type="email"'))}
    ${field('Company', inp('company', c?.company))}${field('Address', inp('address', c?.address))}</div>
    ${field('Notes', `<textarea name="notes">${esc(c?.notes)}</textarea>`)}
    <div class="row"><button class="btn primary">Save</button><button type="button" class="btn" data-action="close-modal">Cancel</button></div></form>`);
  $('#cf', m).onsubmit = act(async (e) => { const r = c ? await PUT('/customers/' + c.id, form(e.target)) : await POST('/customers', form(e.target)); closeModal(); done(r); });
}

async function pageNewTicket(el) {
  const [users, prices] = await Promise.all([GET('/users'), GET('/prices')]);
  let customer = null;
  const pre = new URLSearchParams(location.hash.split('?')[1] || '');
  if (pre.get('customer')) customer = await GET('/customers/' + pre.get('customer'));
  el.innerHTML = pageTop('New repair ticket') + `<form id="tf"><div class="split"><div class="grid">
    <div class="card"><h2>Customer</h2><div id="cust"></div></div>
    <div class="card"><h2>Device</h2><div class="grid g3">
      ${field('Type', sel('device_type', ['Phone', 'Tablet', 'Laptop', 'Desktop', 'Watch', 'Console', 'Other'], 'Phone'))}
      ${field('Brand', inp('brand', '', 'list="brands" placeholder="Apple"'))}${field('Model', inp('model', '', 'placeholder="iPhone 13"'))}
      ${field('IMEI / Serial', inp('serial'))}${field('Passcode / pattern', inp('passcode'))}${field('Priority', sel('priority', ['low', 'normal', 'high', 'urgent'], 'normal'))}</div>
      <datalist id="brands">${['Apple', 'Samsung', 'Google', 'Motorola', 'OnePlus', 'LG', 'Huawei', 'Xiaomi', 'Dell', 'HP', 'Lenovo'].map((b) => `<option value="${b}">`).join('')}</datalist>
      ${(S.ticket_custom_fields || []).length ? `<div class="grid g3">${customInputs()}</div>` : ''}
      ${field('Problem described by customer', '<textarea name="issue" required></textarea>')}
      ${prices.length ? field('Quick pick from price list', `<select id="pp"><option value="">—</option>${prices.map((p) => `<option value="${p.id}">${esc(p.brand)} ${esc(p.model)} – ${esc(p.repair)} (${money(p.price)})</option>`).join('')}</select>`) : ''}
    </div>
    <div class="card"><h2>Pre-repair checklist</h2><div class="checks">${S.checklist.map((c, i) => `<label class="check"><input type="checkbox" name="chk_${i}"> ${esc(c)}</label>`).join('')}</div></div>
  </div><div class="grid">
    <div class="card"><h2>Job</h2>
      ${field('Repair type', repairTypeSel())}
      ${field('Estimate', inp('estimate', '', 'type="number" step="0.01" min="0"'))}
      <div class="grid g2">${field('Deposit taken', inp('deposit', '', 'type="number" step="0.01" min="0" placeholder="0.00"'))}${field('Paid by', sel('deposit_method', PAY_METHODS, 'cash'))}</div>
      ${field('Due date', inp('due_date', localDate(new Date(), 1), 'type="date"'))}
      ${field('Assign to', sel('assigned_to', [['', 'Unassigned'], ...users.filter((u) => u.active).map((u) => [u.id, u.name])], ''))}
      ${field('Warranty (days)', inp('warranty_days', S.default_warranty_days, 'type="number" min="0"'))}
      <button class="btn primary" style="width:100%;justify-content:center">Create ticket</button>
    </div></div></div></form>`;
  const showCustomer = (c) => {
    customer = c;
    $('#cust').innerHTML = `<div class="row" style="justify-content:space-between"><div><b>${esc(c.first_name)} ${esc(c.last_name)}</b><div class="muted small">${esc(c.phone)} ${esc(c.email)}</div></div><button type="button" class="btn sm" id="chg">Change</button></div>`;
    $('#chg').onclick = () => customerPicker($('#cust'), showCustomer);
  };
  customer ? showCustomer(customer) : customerPicker($('#cust'), showCustomer);
  if ($('#pp')) $('#pp').onchange = (e) => {
    const p = prices.find((x) => x.id == e.target.value);
    if (!p) { const f = $('#tf'); delete f.dataset.price; delete f.dataset.priceItem; delete f.dataset.priceDesc; return; }
    const f = $('#tf'); f.brand.value = p.brand; f.model.value = p.model; f.estimate.value = p.price; f.warranty_days.value = p.warranty_days;
    const rt = (S.repair_types || []).find((x) => x.toLowerCase() === p.repair.toLowerCase()) || (S.repair_types || []).find((x) => p.repair.toLowerCase().includes(x.toLowerCase().split(' ')[0]));
    if (rt) f.repair_type.value = rt;
    if (!f.issue.value) f.issue.value = p.repair; f.dataset.priceItem = p.item_id || ''; f.dataset.priceDesc = `${p.repair} – ${p.brand} ${p.model}`; f.dataset.price = p.price;
  };
  $('#tf').onsubmit = act(async (e) => {
    if (!customer) throw new Error('Pick or create a customer first');
    const f = form(e.target);
    const pre_checklist = {}; S.checklist.forEach((c, i) => (pre_checklist[c] = !!f['chk_' + i]));
    const items = e.target.dataset.price ? [{ description: e.target.dataset.priceDesc, unit_price: Number(e.target.dataset.price), kind: 'labor' }] : [];
    // If the price-list entry is linked to a part, reserve it; the repair price covers part + labor.
    if (e.target.dataset.priceItem) items[0] = { item_id: Number(e.target.dataset.priceItem), description: e.target.dataset.priceDesc, unit_price: Number(e.target.dataset.price) };
    const t = await POST('/tickets', { customer_id: customer.id, device_type: f.device_type, brand: f.brand, model: f.model, serial: f.serial, passcode: f.passcode, priority: f.priority, issue: f.issue, estimate: f.estimate || 0, due_date: f.due_date, assigned_to: f.assigned_to ? Number(f.assigned_to) : null, warranty_days: f.warranty_days, pre_checklist, items, repair_type: f.repair_type, custom: readCustom(e.target), deposit: f.deposit ? { amount: f.deposit, method: f.deposit_method } : null });
    toast('Ticket ' + t.number + ' created');
    location.hash = '#/tickets/' + t.id;
  });
}

async function pageTicket(el, id) {
  const [t, users] = await Promise.all([GET('/tickets/' + id), GET('/users')]);
  const trackUrl = `${S.public_url ? S.public_url.replace(/\/$/, '') : location.origin}/track/${t.tracking_code}`;
  const chk = (obj) => Object.keys(obj).length ? Object.entries(obj).map(([k, v]) => `<span class="pill ${v ? 'ok' : 'bad'}">${v ? '✓' : '✗'} ${esc(k)}</span>`).join(' ') : '<span class="muted">Not recorded</span>';
  el.innerHTML = pageTop(`Ticket <span class="mono">${esc(t.number)}</span> ${statusPill(t.status)}`, `
      <button class="btn" id="plabel">Print label</button><button class="btn" id="preceipt">Print receipt</button><button class="btn" id="receipt80">Print 80mm receipt</button>
      ${t.invoice_id ? `<a class="btn primary" href="#/invoices/${t.invoice_id}">View invoice</a>` : `<button class="btn primary" id="inv">Create invoice</button>`}`) + `
  <div class="split"><div class="grid">
    <div class="card"><div class="row" style="justify-content:space-between;align-items:flex-start"><div>
      <h2>${esc([t.brand, t.model].join(' ').trim() || t.device_type)}</h2><div class="muted">${esc(t.device_type)} · IMEI/Serial <span class="mono">${esc(t.serial || '—')}</span>${t.passcode ? ` · Passcode <span class="mono">${esc(t.passcode)}</span>` : ''}</div>
      <p>${esc(t.issue)}</p>
      ${t.repair_type ? `<span class="pill brand">${esc(t.repair_type)}</span> ` : ''}${Object.entries(t.custom || {}).map(([k, v]) => `<span class="pill">${esc(k)}: ${esc(v)}</span>`).join(' ')}</div><button class="btn sm" id="edit">Edit</button></div>
      <h3>Pre-repair check</h3><div>${chk(t.pre_checklist)}</div>
      <h3 style="margin-top:10px">Post-repair check</h3><div>${chk(t.post_checklist)} <button class="btn sm" id="post">Record</button></div>
    </div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Parts & labor</h2><div class="row"><button class="btn sm" id="addpart">+ Part</button><button class="btn sm" id="addlabor">+ Labor</button></div></div>
      ${t.items.length ? `<table><tr><th>Description</th><th class="right">Qty</th><th class="right">Price</th><th></th></tr>${t.items.map((i) => `<tr><td>${esc(i.description)} <span class="pill">${esc(i.kind)}</span></td><td class="right">${i.qty}</td><td class="right">${money(i.qty * i.unit_price)}</td><td class="right">${t.invoice_id ? '' : `<button class="btn sm danger" data-rm="${i.id}">✕</button>`}</td></tr>`).join('')}
        <tr><td colspan="2"><b>Total (before tax)</b></td><td class="right"><b>${money(t.items_total)}</b></td><td></td></tr></table>` : `<div class="muted">No parts or labor yet. Estimate: ${money(t.estimate)}</div>`}
    </div>
    <div class="card"><h2>Notes</h2><form id="nf"><textarea name="body" placeholder="Add a note…" required></textarea>
      <div class="row" style="margin-top:6px">${sel('type', [['internal', 'Internal (staff only)'], ['diagnostic', 'Diagnostic (customer can see)']], 'internal')}<button class="btn primary">Add note</button></div></form>
      <div class="notes" style="margin-top:10px">${t.notes.map((n) => `<div class="note ${n.type === 'system' ? 'system' : ''}"><div class="meta">${dt(n.created_at)} · ${esc(n.user_name || 'System')} ${n.type === 'diagnostic' ? '<span class="pill brand">customer-visible</span>' : n.type === 'internal' ? '<span class="pill">internal</span>' : ''}</div>${esc(n.body)}</div>`).join('')}</div>
    </div>
  </div><div class="grid">
    <div class="card"><h2>Status</h2>${field('Status', sel('status', S.ticket_statuses, t.status))}
      ${field('Assigned to', sel('assigned_to', [['', 'Unassigned'], ...users.map((u) => [u.id, u.name])], t.assigned_to || ''))}
      ${field('Due date', inp('due_date', t.due_date || '', 'type="date"'))}
      <div class="small muted">Customers are notified on: ${esc(S.notify_statuses.join(', '))}</div></div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Time on this job</h2><b>${dur(t.minutes_total)}</b></div>
      ${(() => { const mine = t.time.find((x) => !x.stopped_at && x.user_id === ME.id); return mine ? `<button class="btn danger" id="tstop" style="width:100%;justify-content:center">■ Stop timer (started ${new Date(mine.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})</button>` : `<button class="btn primary" id="tstart" style="width:100%;justify-content:center">▶ Start timer</button>`; })()}
      <div class="small" style="margin-top:8px">${t.time.slice(0, 6).map((x) => `<div class="row" style="justify-content:space-between"><span>${esc(x.user_name)} · ${d(x.started_at)}</span><span>${x.stopped_at ? dur(x.minutes) : '<span class="pill ok">running</span>'}</span></div>`).join('')}</div>
      <button class="btn sm" id="tadd" style="margin-top:6px">+ Add time manually</button></div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Deposits</h2><b>${money(t.deposits.reduce((a, x) => a + x.amount, 0))}</b></div>
      ${t.deposits.length ? t.deposits.map((x) => `<div class="row small" style="justify-content:space-between"><span>${d(x.created_at)} · ${esc(x.method)}${x.reference ? ' · ' + esc(x.reference) : ''}</span><span>${money(x.amount)} ${x.invoice_id ? '<span class="pill ok">applied</span>' : isRole('manager') ? `<button class="btn sm danger" data-dep="${x.id}">✕</button>` : ''}</span></div>`).join('') : '<div class="muted small">No deposit taken.</div>'}
      ${t.invoice_id ? '' : '<button class="btn sm" id="dadd" style="margin-top:8px">+ Take deposit</button>'}
      <div class="small muted" style="margin-top:6px">Deposits are applied automatically when you create the invoice.</div></div>
    <div class="card"><h2>Customer</h2><a href="#/customers/${t.customer_id}"><b>${esc(t.customer_name)}</b></a><div class="muted">${esc(t.customer_phone)}<br>${esc(t.customer_email)}</div>
      <div class="hr"></div><h3>Tracking link</h3><div class="code">${esc(trackUrl)}</div><div class="row" style="margin-top:6px"><button class="btn sm" id="copy">Copy</button><a class="btn sm" target="_blank" href="${esc(trackUrl)}">Open</a></div></div>
    <div class="card"><h2>Terms & signature</h2>${t.signature ? `<img class="sig-img" src="${esc(t.signature)}" alt="signature"><div class="small muted">Accepted ${dt(t.terms_accepted_at)}</div>` : `<p class="small muted">${esc(S.terms)}</p><button class="btn" id="sign">Collect signature</button>`}</div>
    <div class="card small muted">Created ${dt(t.created_at)}<br>Updated ${dt(t.updated_at)}<br>Warranty ${esc(t.warranty_days)} days</div>
  </div></div>`;
  const reload = () => pageTicket(el, id);
  const upd = (patch) => act(async () => { await PUT('/tickets/' + t.id, patch()); toast('Saved'); reload(); });
  $('[name=status]', el).onchange = (e) => upd(() => ({ status: e.target.value }))();
  $('[name=assigned_to]', el).onchange = (e) => upd(() => ({ assigned_to: e.target.value ? Number(e.target.value) : null }))();
  $('[name=due_date]', el).onchange = (e) => upd(() => ({ due_date: e.target.value }))();
  $('#nf').onsubmit = act(async (e) => { await POST(`/tickets/${t.id}/notes`, form(e.target)); reload(); });
  $('#copy').onclick = () => navigator.clipboard.writeText(trackUrl).then(() => toast('Copied'));
  $$('[data-rm]', el).forEach((b) => (b.onclick = act(async () => { await DEL(`/tickets/${t.id}/items/${b.dataset.rm}`); reload(); })));
  if ($('#inv')) $('#inv').onclick = act(async () => { const inv = await POST(`/tickets/${t.id}/invoice`); toast('Invoice ' + inv.number); location.hash = '#/invoices/' + inv.id; });
  $('#addpart').onclick = () => pickItem(async (item, qty) => { await POST(`/tickets/${t.id}/items`, { item_id: item.id, qty }); reload(); });
  $('#addlabor').onclick = () => {
    const m = modal(`<h2>Add labor</h2><form id="lf">${field('Description', inp('description', 'Labor', 'required autofocus'))}${field('Price', inp('unit_price', '', 'type="number" step="0.01" required'))}<button class="btn primary">Add</button></form>`);
    $('#lf', m).onsubmit = act(async (e) => { await POST(`/tickets/${t.id}/items`, { ...form(e.target), kind: 'labor' }); closeModal(); reload(); });
  };
  $('#post').onclick = () => {
    const m = modal(`<h2>Post-repair check</h2><form id="pf"><div class="checks">${S.checklist.map((c, i) => `<label class="check"><input type="checkbox" name="c${i}" ${t.post_checklist[c] ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</div><div style="margin-top:12px"><button class="btn primary">Save</button></div></form>`);
    $('#pf', m).onsubmit = act(async (e) => { const f = form(e.target); const post_checklist = {}; S.checklist.forEach((c, i) => (post_checklist[c] = f['c' + i])); await PUT('/tickets/' + t.id, { post_checklist }); closeModal(); reload(); });
  };
  $('#edit').onclick = () => {
    const m = modal(`<h2>Edit device</h2><form id="ef"><div class="grid g2">${field('Brand', inp('brand', t.brand))}${field('Model', inp('model', t.model))}${field('IMEI / Serial', inp('serial', t.serial))}${field('Passcode', inp('passcode', t.passcode))}${field('Estimate', inp('estimate', t.estimate, 'type="number" step="0.01"'))}${field('Priority', sel('priority', ['low', 'normal', 'high', 'urgent'], t.priority))}${field('Repair type', repairTypeSel(t.repair_type))}${customInputs(t.custom)}</div>${field('Issue', `<textarea name="issue">${esc(t.issue)}</textarea>`)}<button class="btn primary">Save</button></form>`);
    $('#ef', m).onsubmit = act(async (e) => { const f = form(e.target); await PUT('/tickets/' + t.id, { ...f, custom: { ...(t.custom || {}), ...readCustom(e.target) } }); closeModal(); reload(); });
  };
  if ($('#tstart')) $('#tstart').onclick = act(async () => { await POST(`/tickets/${t.id}/timer/start`); ME.running_timer = { ticket_id: t.id, number: t.number }; drawTimerBadge(); reload(); });
  if ($('#tstop')) $('#tstop').onclick = act(async () => { await POST(`/tickets/${t.id}/timer/stop`); ME.running_timer = null; drawTimerBadge(); reload(); });
  $('#tadd').onclick = () => {
    const m = modal(`<h2>Add time</h2><form id="tf2">${field('Minutes', inp('minutes', '', 'type="number" min="1" required autofocus'))}${field('Technician', sel('user_id', users.filter((u) => u.active).map((u) => [u.id, u.name]), ME.id))}<button class="btn primary">Add</button></form>`);
    $('#tf2', m).onsubmit = act(async (e) => { const f = form(e.target); await POST(`/tickets/${t.id}/time`, { minutes: f.minutes, user_id: Number(f.user_id) }); closeModal(); reload(); });
  };
  if ($('#dadd')) $('#dadd').onclick = () => {
    const m = modal(`<h2>Take deposit</h2><form id="df">${field('Amount', inp('amount', '', 'type="number" step="0.01" min="0.01" required autofocus'))}${field('Method', sel('method', PAY_METHODS, 'cash'))}${field('Reference (optional)', inp('reference'))}<button class="btn primary">Record deposit</button></form>`);
    $('#df', m).onsubmit = act(async (e) => { await POST(`/tickets/${t.id}/deposits`, form(e.target)); closeModal(); toast('Deposit recorded'); reload(); });
  };
  $$('[data-dep]', el).forEach((b) => (b.onclick = act(async () => { if (!confirm('Remove this deposit? Only do this if you refunded it.')) return; await DEL(`/tickets/${t.id}/deposits/${b.dataset.dep}`); reload(); })));
  if ($('#sign')) $('#sign').onclick = () => signaturePad(async (dataUrl) => { await PUT('/tickets/' + t.id, { signature: dataUrl }); reload(); });
  $('#plabel').onclick = () => printHTML(`<div style="font-family:monospace;padding:4mm"><div style="font-size:20px;font-weight:700">${esc(t.number)}</div><div>${esc(t.customer_name)} ${esc(t.customer_phone)}</div><div>${esc(t.brand)} ${esc(t.model)}</div><div>${esc((t.issue || '').slice(0, 60))}</div><div>Due ${d(t.due_date)}</div>${t.passcode ? `<div>PW: ${esc(t.passcode)}</div>` : ''}</div>`, 'label');
  $('#preceipt').onclick = () => printHTML(`<div class="doc">${docHead('Repair receipt', t.number, t.created_at)}
    <p><b>Customer:</b> ${esc(t.customer_name)} · ${esc(t.customer_phone)}<br><b>Device:</b> ${esc(t.brand)} ${esc(t.model)} · ${esc(t.serial)}<br><b>Problem:</b> ${esc(t.issue)}<br><b>Estimate:</b> ${money(t.estimate)} · <b>Due:</b> ${d(t.due_date)}${t.deposit_total ? ` · <b>Deposit paid:</b> ${money(t.deposit_total)}` : ''}${Object.entries(t.custom || {}).map(([k, v]) => `<br><b>${esc(k)}:</b> ${esc(v)}`).join('')}</p>
    <p><b>Track your repair:</b> ${esc(trackUrl)}</p><p style="font-size:11px">${esc(S.terms)}</p>
    ${t.signature ? `<img src="${esc(t.signature)}" style="max-width:220px">` : '<p>Signature: ______________________</p>'}</div>`);
  $('#receipt80').onclick = () => printHTML(ticketReceiptHTML(t, S, trackUrl), 'receipt');
}
const LOGO_SRC = 'data:image/png;base64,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';
// --- 80mm thermal receipt builders (pure: only esc/money/dt/d) ---
// Shared by the invoice and ticket pages; tested in test/receipt.test.js
// by rendering them with sample data. The receipt is narrow and stacked:
// each line shows the description, then "qty × price" and the amount on
// the next row, with dashed separators. No wide tables.
function invoiceReceiptHTML(inv, S) {
  const sep = '<div class="r-sep"></div>';
  const row = (l, r) => `<div class="r-row"><span>${l}</span><span>${r}</span></div>`;
  const taxRows = inv.tax_inclusive
    ? ((inv.tax2 || 0) > 0
      ? row(`dont ${esc(S.tax_label || 'Tax 1')} incluse`, money(inv.tax1)) + row(`dont ${esc(S.tax_label_2 || 'Tax 2')} incluse`, money(inv.tax2))
      : row(`dont ${esc(S.tax_label || 'Tax')} incluse`, money(inv.tax)))
    : ((inv.tax2 || 0) > 0
      ? row(`${esc(S.tax_label || 'Tax 1')} (${esc(S.tax_rate)} %)`, money(inv.tax1)) + row(`${esc(S.tax_label_2 || 'Tax 2')} (${esc(S.tax_rate_2)} %)`, money(inv.tax2))
      : row(`${esc(S.tax_label || 'Tax')} (${esc(S.tax_rate)} %)`, money(inv.tax)));
  return `<div>
    <div class="r-center"><img src="${LOGO_SRC}" class="r-logo" alt="StationCell"><br>${esc(S.store_address)}<br>${esc(S.store_phone)}</div>
    ${sep}
    <div class="r-center"><b style="font-size:16px">${inv.status === 'paid' ? 'Reçu' : 'Facture'} ${esc(inv.number)}</b><br>${dt(inv.created_at)}</div>
    <div>Client : ${esc(inv.customer_name || 'Walk-in')}</div>
    ${inv.ticket_number ? `<div>Ticket : ${esc(inv.ticket_number)}</div>` : ''}
    ${sep}
    ${inv.lines.map((l) => `<div>${esc(l.description)}</div>${row(`${l.qty} x ${money(l.unit_price)}`, money(l.qty * l.unit_price))}`).join('')}
    ${sep}
    ${row('Sous-total', money(inv.subtotal))}
    ${inv.discount ? row('Rabais', '−' + money(inv.discount)) : ''}
    ${taxRows}
    <div class="r-row" style="font-size:16px"><b>Total</b><b>${money(inv.total)}</b></div>
    ${row('Payé', money(inv.paid))}
    ${inv.balance > 0 ? row('Solde', money(inv.balance)) : ''}
    ${inv.payments.length ? `<div>Modes : ${inv.payments.map((p) => `${esc(p.method)} ${money(p.amount)}`).join(', ')}</div>` : ''}
    ${sep}
    <div class="r-center">Merci de votre visite !</div>
    ${S.terms ? `<div class="r-terms">${esc(S.terms)}</div>` : ''}
    </div>`;
}
function ticketReceiptHTML(t, S, trackUrl) {
  const sep = '<div class="r-sep"></div>';
  const row = (l, r) => `<div class="r-row"><span>${l}</span><span>${r}</span></div>`;
  return `<div>
    <div class="r-center"><img src="${LOGO_SRC}" class="r-logo" alt="StationCell"><br>${esc(S.store_address)}<br>${esc(S.store_phone)}</div>
    ${sep}
    <div class="r-center"><b style="font-size:16px">Reçu de réparation ${esc(t.number)}</b><br>${dt(t.created_at)}</div>
    <div>Client : ${esc(t.customer_name)} ${esc(t.customer_phone)}</div>
    <div>Appareil : ${esc([t.brand, t.model].join(' ').trim() || t.device_type)}${t.serial ? ` · ${esc(t.serial)}` : ''}</div>
    <div>Problème : ${esc(t.issue)}</div>
    ${sep}
    ${row('Estimation', money(t.estimate))}
    ${t.deposit_total ? row('Acompte payé', money(t.deposit_total)) : ''}
    ${row('Échéance', d(t.due_date))}
    ${Object.entries(t.custom || {}).map(([k, v]) => row(esc(k), esc(v))).join('')}
    ${sep}
    <div>Suivi : ${esc(trackUrl)}</div>
    ${S.terms ? `<div class="r-terms">${esc(S.terms)}</div>` : ''}
    <div class="r-center">Signature : ______________________</div>
    </div>`;
}
function docHead(title, number, date) {
  return `<div class="head"><div><div style="font-size:18px;font-weight:700">${esc(S.store_name)}</div><div>${esc(S.store_address)}</div><div>${esc(S.store_phone)} ${esc(S.store_email)}</div></div>
    <div style="text-align:right"><div style="font-size:18px;font-weight:700">${esc(title)}</div><div>${esc(number)}</div><div>${dt(date)}</div></div></div>`;
}
function signaturePad(onSave) {
  const m = modal(`<h2>Customer signature</h2><p class="small muted">${esc(S.terms)}</p><canvas class="sig" width="600" height="200"></canvas>
    <div class="row" style="margin-top:10px"><button class="btn primary" id="ok">I agree & sign</button><button class="btn" id="clr">Clear</button><button class="btn" data-action="close-modal">Cancel</button></div>`);
  const c = $('canvas', m); const ctx = c.getContext('2d'); let drawing = false; let drawn = false;
  ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
  const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
  c.onpointerdown = (e) => { drawing = true; c.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); };
  c.onpointermove = (e) => { if (!drawing) return; ctx.lineTo(...pos(e)); ctx.stroke(); drawn = true; };
  c.onpointerup = () => (drawing = false);
  $('#clr', m).onclick = () => { ctx.clearRect(0, 0, c.width, c.height); drawn = false; };
  $('#ok', m).onclick = act(async () => { if (!drawn) throw new Error('Please sign first'); await onSave(c.toDataURL('image/png')); closeModal(); toast('Signature saved'); });
}
function pickItem(onPick, { services = true } = {}) {
  const m = modal(`<h2>Add item</h2><div class="row"><input class="grow" id="iq" placeholder="Search parts by name, SKU, barcode…" autofocus><input id="qty" type="number" value="1" min="1" style="width:80px"></div><div id="ir" style="margin-top:8px"></div>`, { wide: true });
  const load = async () => {
    const rows = (await GET('/items?q=' + encodeURIComponent($('#iq', m).value))).filter((i) => services || i.kind !== 'service');
    $('#ir', m).innerHTML = `<table>${rows.slice(0, 30).map((i) => `<tr class="click" data-id="${i.id}"><td>${esc(i.name)}<div class="small muted mono">${esc(i.sku)}</div></td><td>${esc(i.kind)}</td><td class="right">${i.kind === 'service' ? '' : `${i.stock} in stock`}</td><td class="right">${money(i.price)}</td></tr>`).join('')}</table>`;
    $$('tr[data-id]', m).forEach((tr) => (tr.onclick = act(async () => { await onPick(rows.find((i) => i.id == tr.dataset.id), Number($('#qty', m).value) || 1); closeModal(); })));
  };
  let t; $('#iq', m).oninput = () => { clearTimeout(t); t = setTimeout(load, 150); }; load();
}

// ------------------------------------------------------------------ customers
async function pageCustomers(el) {
  el.innerHTML = pageTop('Customers', `<button class="btn primary" id="new">+ New customer</button>`) + `<div class="card"><input id="q" placeholder="Search name, phone, email, company…" autofocus><div id="res" style="margin-top:10px"></div></div>`;
  const load = async () => {
    const rows = await GET('/customers?q=' + encodeURIComponent($('#q').value));
    $('#res').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Name</th><th>Phone</th><th>Email</th><th>Company</th><th class="right">Tickets</th></tr>${rows.map((c) => `<tr class="click" data-href="#/customers/${c.id}"><td>${esc(c.first_name)} ${esc(c.last_name)}</td><td>${esc(c.phone)}</td><td>${esc(c.email)}</td><td>${esc(c.company)}</td><td class="right">${c.ticket_count}</td></tr>`).join('')}</table></div>` : '<div class="empty">No customers yet.</div>';
    bindRows(el);
  };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 200); };
  $('#new').onclick = () => editCustomer(null, (c) => (location.hash = '#/customers/' + c.id));
  load();
}
async function pageCustomer(el, id) {
  const c = await GET('/customers/' + id);
  el.innerHTML = pageTop(`${esc(c.first_name)} ${esc(c.last_name)}`, `<button class="btn" id="edit">Edit</button>${isRole('manager') ? '<button class="btn" id="credit">Store credit</button>' : ''}<a class="btn primary" href="#/tickets/new?customer=${c.id}">+ New ticket</a>`) + `
  <div class="split"><div class="grid">
    <div class="card"><h2>Tickets</h2>${c.tickets.length ? `<table>${c.tickets.map((t) => `<tr class="click" data-href="#/tickets/${t.id}"><td class="mono">${esc(t.number)}</td><td>${esc(t.brand)} ${esc(t.model)}<div class="small muted">${esc(t.issue)}</div></td><td>${statusPill(t.status)}</td><td>${d(t.created_at)}</td></tr>`).join('')}</table>` : '<div class="muted">None</div>'}</div>
    <div class="card"><h2>Invoices</h2>${c.invoices.length ? `<table>${c.invoices.map((i) => `<tr class="click" data-href="#/invoices/${i.id}"><td class="mono">${esc(i.number)}</td><td>${statusPill(i.status)}</td><td class="right">${money(i.total)}</td><td>${d(i.created_at)}</td></tr>`).join('')}</table>` : '<div class="muted">None</div>'}</div>
  </div><div class="card"><h2>Contact</h2><div>${esc(c.phone)}</div><div>${esc(c.email)}</div><div>${esc(c.company)}</div><div>${esc(c.address)}</div>
    <div class="hr"></div><h3>Store credit</h3><div class="stat"><div class="n">${money(c.store_credit)}</div></div>
    ${c.notes ? `<div class="hr"></div><h3>Notes</h3><div>${esc(c.notes)}</div>` : ''}<div class="small muted" style="margin-top:10px">Customer since ${d(c.created_at)}</div></div></div>`;
  bindRows(el);
  $('#edit').onclick = () => editCustomer(c, () => pageCustomer(el, id));
  if ($('#credit')) $('#credit').onclick = () => {
    const m = modal(`<h2>Adjust store credit</h2><form id="sf">${field('Amount (negative to deduct)', inp('amount', '', 'type="number" step="0.01" required autofocus'))}${field('Reason', inp('reason'))}<button class="btn primary">Save</button></form>`);
    $('#sf', m).onsubmit = act(async (e) => { await POST(`/customers/${c.id}/store-credit`, form(e.target)); closeModal(); pageCustomer(el, id); });
  };
}

// ------------------------------------------------------------------ inventory
async function pageInventory(el) {
  el.innerHTML = pageTop('Inventory', `${isRole('manager') ? '<button class="btn" id="imp">Import CSV</button><button class="btn" id="count">Stock count</button><button class="btn primary" id="new">+ New item</button>' : ''}`) + `
    <div class="card"><div class="row"><input class="grow" id="q" placeholder="Search name, SKU, barcode (scanners work here)…" autofocus>${sel('kind', [['', 'All types'], ['part', 'Parts'], ['product', 'Products'], ['service', 'Services']], '')}<label class="check"><input type="checkbox" id="low"> Low stock only</label></div><div id="res" style="margin-top:10px"></div></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#q').value, kind: $('[name=kind]', el).value, low: $('#low').checked ? '1' : '' });
    const rows = await GET('/items?' + qs);
    $('#res').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Item</th><th>Category</th><th>Supplier</th><th class="right">Cost</th><th class="right">Price</th><th class="right">Stock</th></tr>
      ${rows.map((i) => `<tr class="click" data-href="#/inventory/${i.id}"><td>${esc(i.name)}<div class="small muted mono">${esc(i.sku)}</div></td><td>${esc(i.category)}</td><td>${esc(i.supplier)}</td><td class="right">${money(i.cost)}</td><td class="right">${money(i.price)}</td>
      <td class="right">${i.kind === 'service' ? '—' : `<span class="pill ${i.stock <= i.min_stock ? 'bad' : 'ok'}">${i.stock}</span>`}</td></tr>`).join('')}</table></div>` : '<div class="empty">No items.</div>';
    bindRows(el);
  };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 150); };
  $('[name=kind]', el).onchange = load; $('#low').onchange = load;
  if ($('#new')) {
    $('#new').onclick = () => editItem(null, (i) => (location.hash = '#/inventory/' + i.id));
    $('#imp').onclick = importItems(load);
    $('#count').onclick = stockCount;
  }
  load();
}
function editItem(i, done) {
  const m = modal(`<h2>${i ? 'Edit' : 'New'} item</h2><form id="itf"><div class="grid g2">
    ${field('Name', inp('name', i?.name, 'required autofocus'))}${field('Type', sel('kind', [['part', 'Part'], ['product', 'Retail product'], ['service', 'Service / labor']], i?.kind || 'part'))}
    ${field('SKU (blank = auto)', inp('sku', i?.sku))}${field('Barcode', inp('barcode', i?.barcode))}
    ${field('Category', inp('category', i?.category, 'list="cats"'))}${field('Supplier', inp('supplier', i?.supplier ?? (S.p4c_enabled ? 'Parts4Cells' : ''), 'list="sup"'))}
    ${field('Supplier SKU', inp('supplier_sku', i?.supplier_sku))}${field('Low-stock level', inp('min_stock', i?.min_stock ?? 2, 'type="number" step="1"'))}
    ${field('Cost', inp('cost', i?.cost ?? '', 'type="number" step="0.01"'))}${field('Price', inp('price', i?.price ?? '', 'type="number" step="0.01"'))}
    ${i ? '' : field('Opening stock', inp('stock', 0, 'type="number"'))}<div class="field"><label>&nbsp;</label><label class="check"><input type="checkbox" name="taxable" ${i?.taxable === 0 ? '' : 'checked'}> Taxable</label></div>
    </div><datalist id="sup">${S.p4c_enabled ? '<option value="Parts4Cells">' : ''}</datalist><datalist id="cats">${(S.pos_sections || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist><button class="btn primary">Save</button></form>`);
  $('#itf', m).onsubmit = act(async (e) => { const f = form(e.target); const r = i ? await PUT('/items/' + i.id, f) : await POST('/items', f); closeModal(); done(r); });
}
const importItems = (reload) => () => {
  const m = modal(`<h2>Import items from CSV</h2><p class="small muted">Columns (header row required): name, sku, category, kind, cost, price, stock, min_stock, supplier, supplier_sku, barcode</p><input type="file" id="file" accept=".csv,text/csv"><div id="prev" class="small muted" style="margin:8px 0"></div><button class="btn primary" id="go" disabled>Import</button>`);
  let items = [];
  $('#file', m).onchange = async (e) => {
    const text = await e.target.files[0].text();
    const rows = parseCSV(text); const head = rows.shift().map((h) => h.trim().toLowerCase());
    items = rows.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
    $('#prev', m).textContent = `${items.length} items ready to import.`; $('#go', m).disabled = !items.length;
  };
  $('#go', m).onclick = act(async () => { const r = await POST('/items/import', { items }); closeModal(); toast(`Imported ${r.length} items`); reload(); });
};
function parseCSV(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
async function stockCount() {
  const items = (await GET('/items')).filter((i) => i.kind !== 'service');
  const m = modal(`<h2>Stock count</h2><p class="small muted">Enter what you physically counted. Only changed rows are adjusted.</p><form id="scf"><table>${items.map((i) => `<tr><td>${esc(i.name)}<div class="small muted">${esc(i.sku)}</div></td><td class="right muted">${i.stock}</td><td style="width:100px"><input type="number" data-id="${i.id}" data-was="${i.stock}" value="${i.stock}"></td></tr>`).join('')}</table><div style="margin-top:10px"><button class="btn primary">Save count</button></div></form>`, { wide: true });
  $('#scf', m).onsubmit = act(async (e) => {
    const counts = $$('input[data-id]', m).filter((x) => x.value !== x.dataset.was).map((x) => ({ item_id: Number(x.dataset.id), counted: Number(x.value) }));
    if (counts.length) await POST('/stock-count', { counts });
    closeModal(); toast(`${counts.length} items adjusted`); route();
  });
}
async function pageItem(el, id) {
  const i = await GET('/items/' + id);
  const p4c = S.p4c_enabled && i.kind !== 'service' ? (S.p4c_search_url || '').replace('{query}', encodeURIComponent(i.supplier_sku || i.name)) : '';
  el.innerHTML = pageTop(esc(i.name), `${p4c ? `<a class="btn" target="_blank" rel="noopener" href="${esc(p4c)}">Find on Parts4Cells ↗</a>` : ''}${isRole('manager') ? `<button class="btn" id="adj">Adjust stock</button><button class="btn" id="ser">Add serials</button><button class="btn" id="edit">Edit</button><button class="btn danger" id="del">Archive</button>` : ''}`) + `
  <div class="grid g4"><div class="card stat"><div class="n">${i.kind === 'service' ? '—' : i.stock}</div><div class="l">In stock (alert at ${i.min_stock})</div></div>
    <div class="card stat"><div class="n">${money(i.price)}</div><div class="l">Price</div></div><div class="card stat"><div class="n">${money(i.cost)}</div><div class="l">Cost</div></div>
    <div class="card stat"><div class="n">${i.price ? Math.round(((i.price - i.cost) / i.price) * 100) : 0}%</div><div class="l">Margin</div></div></div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><h2>Stock history</h2>${i.moves.length ? `<table>${i.moves.map((m) => `<tr><td>${dt(m.created_at)}</td><td>${esc(m.reason)} <span class="muted mono">${esc(m.ref)}</span></td><td class="right"><b>${m.qty > 0 ? '+' : ''}${esc(m.qty)}</b></td></tr>`).join('')}</table>` : '<div class="muted">No movements.</div>'}</div>
  <div class="card"><h2>Details</h2><table><tr><td class="muted">SKU</td><td class="mono">${esc(i.sku)}</td></tr><tr><td class="muted">Barcode</td><td class="mono">${esc(i.barcode)}</td></tr><tr><td class="muted">Category</td><td>${esc(i.category)}</td></tr><tr><td class="muted">Supplier</td><td>${esc(i.supplier)} <span class="mono">${esc(i.supplier_sku)}</span></td></tr><tr><td class="muted">Taxable</td><td>${i.taxable ? 'Yes' : 'No'}</td></tr></table>
    ${i.serials.length ? `<h3 style="margin-top:12px">Serials / IMEIs</h3>${i.serials.map((s) => `<span class="pill mono">${esc(s.serial)}</span>`).join(' ')}` : ''}</div></div>`;
  if (!$('#edit')) return;
  $('#edit').onclick = () => editItem(i, () => pageItem(el, id));
  $('#del').onclick = act(async () => { if (!confirm('Archive this item?')) return; await DEL('/items/' + id); location.hash = '#/inventory'; });
  $('#adj').onclick = () => {
    const m = modal(`<h2>Adjust stock</h2><form id="af">${field('Quantity (+ add / − remove)', inp('qty', '', 'type="number" required autofocus'))}${field('Reason', sel('reason', ['Received', 'Damaged', 'Returned to supplier (RMA)', 'Lost', 'Correction'], 'Received'))}${field('Reference', inp('ref'))}<button class="btn primary">Save</button></form>`);
    $('#af', m).onsubmit = act(async (e) => { await POST(`/items/${id}/adjust`, form(e.target)); closeModal(); pageItem(el, id); });
  };
  $('#ser').onclick = () => {
    const m = modal(`<h2>Add serial numbers / IMEIs</h2><form id="sf"><textarea name="s" placeholder="One per line" autofocus></textarea><button class="btn primary">Add</button></form>`);
    $('#sf', m).onsubmit = act(async (e) => { await POST(`/items/${id}/serials`, { serials: e.target.s.value.split('\n') }); closeModal(); pageItem(el, id); });
  };
}

// ------------------------------------------------------------------ repair price list
async function pagePrices(el) {
  const rows = await GET('/prices');
  el.innerHTML = pageTop('Repair price list', isRole('manager') ? '<button class="btn primary" id="new">+ Add price</button>' : '') + `
    <div class="card"><p class="muted small" style="margin-top:0">Used for quick quotes at check-in and by AI assistants connected over MCP.</p><input id="q" placeholder="Filter…"><div id="res" style="margin-top:10px"></div></div>`;
  const draw = () => {
    const q = $('#q').value.toLowerCase();
    const list = rows.filter((p) => `${p.brand} ${p.model} ${p.repair}`.toLowerCase().includes(q));
    $('#res').innerHTML = list.length ? `<table><tr><th>Device</th><th>Repair</th><th>Linked part</th><th class="right">Price</th><th></th></tr>${list.map((p) => `<tr><td>${esc(p.brand)} ${esc(p.model)}</td><td>${esc(p.repair)}</td><td>${esc(p.part_name || '')}${p.part_name ? ` <span class="pill ${p.part_stock > 0 ? 'ok' : 'bad'}">${p.part_stock}</span>` : ''}</td><td class="right">${money(p.price)}</td><td class="right">${isRole('manager') ? `<button class="btn sm" data-e="${p.id}">Edit</button> <button class="btn sm danger" data-d="${p.id}">✕</button>` : ''}</td></tr>`).join('')}</table>` : '<div class="empty">No prices yet.</div>';
    $$('[data-e]', el).forEach((b) => (b.onclick = () => editPrice(rows.find((p) => p.id == b.dataset.e))));
    $$('[data-d]', el).forEach((b) => (b.onclick = act(async () => { await DEL('/prices/' + b.dataset.d); pagePrices(el); })));
  };
  const editPrice = async (p) => {
    const items = (await GET('/items?kind=part'));
    const m = modal(`<h2>${p ? 'Edit' : 'Add'} repair price</h2><form id="pf"><div class="grid g2">${field('Brand', inp('brand', p?.brand, 'required autofocus'))}${field('Model', inp('model', p?.model, 'required'))}${field('Repair', inp('repair', p?.repair, 'required placeholder="Screen replacement"'))}${field('Price', inp('price', p?.price, 'type="number" step="0.01" required'))}${field('Minutes', inp('minutes', p?.minutes ?? 60, 'type="number"'))}${field('Warranty days', inp('warranty_days', p?.warranty_days ?? S.default_warranty_days, 'type="number"'))}</div>${field('Linked part (reserved at check-in)', sel('item_id', [['', '— none —'], ...items.map((i) => [i.id, i.name])], p?.item_id || ''))}<button class="btn primary">Save</button></form>`);
    $('#pf', m).onsubmit = act(async (e) => { const f = form(e.target); p ? await PUT('/prices/' + p.id, f) : await POST('/prices', f); closeModal(); pagePrices(el); });
  };
  $('#q').oninput = draw; if ($('#new')) $('#new').onclick = () => editPrice(null); draw();
}

// ------------------------------------------------------------------ point of sale
async function pagePOS(el) {
  const cart = []; let customer = null; let discount = 0; let section = ''; let taxInclusive = false;
  const items = await GET('/items');
  const sections = S.pos_sections || [];
  // Section buttons match item categories ignoring case, accents and extra spaces.
  const normSec = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  el.innerHTML = pageTop('Point of sale') + `<div class="pos"><div class="card">
      <input id="q" placeholder="Scan barcode or search products…" autofocus><div class="row" id="secs" style="margin-top:10px;flex-wrap:wrap"></div><div class="tiles" id="tiles" style="margin-top:10px"></div></div>
    <div class="card"><h2>Sale</h2><div id="cust"></div><div class="hr"></div><div id="cart"></div></div></div>`;
  const drawSecs = () => {
    $('#secs').innerHTML = [''].concat(sections).map((s) => `<button class="btn sm${section === s ? ' primary' : ''}" data-sec="${esc(s)}">${s === '' ? 'All' : esc(s)}</button>`).join('');
    $$('#secs [data-sec]', el).forEach((b) => (b.onclick = () => { section = b.dataset.sec; drawSecs(); tiles(); }));
  };
  const tiles = () => {
    const q = $('#q').value.toLowerCase();
    const list = items.filter((i) => (!section || normSec(i.category) === normSec(section)) && (!q || `${i.name} ${i.sku} ${i.barcode} ${i.category}`.toLowerCase().includes(q))).slice(0, 60);
    $('#tiles').innerHTML = list.map((i) => `<button class="tile" data-id="${i.id}"><b>${esc(i.name)}</b><span class="muted small">${money(i.price)}${i.kind !== 'service' ? ` · ${i.stock} left` : ''}</span></button>`).join('') || (section ? '<div class="muted">No items in this section</div>' : '<div class="muted">No match</div>');
    $$('.tile', el).forEach((b) => (b.onclick = () => add(items.find((i) => i.id == b.dataset.id))));
  };
  const add = (i) => { const l = cart.find((x) => x.item_id === i.id && x.description === i.name); l ? l.qty++ : cart.push({ item_id: i.id, description: i.name, qty: 1, unit_price: i.price, taxable: i.taxable }); draw(); };
  const totals = () => {
    const sub = cart.reduce((a, l) => a + l.qty * l.unit_price, 0);
    const taxBase = cart.reduce((a, l) => a + (l.taxable ? l.qty * l.unit_price : 0), 0);
    const disc = Math.min(discount, sub); const taxable = Math.max(0, taxBase - (sub ? disc * taxBase / sub : 0));
    if (taxInclusive) {
      // Prices already include the taxes: pull them out of the taxable part.
      // The second tax absorbs the rounding so base + tax1 + tax2 = price.
      const base = Math.round(taxable / (1 + S.tax_rate / 100 + (S.tax_rate_2 || 0) / 100) * 100) / 100;
      const tax1 = Math.round(base * (S.tax_rate / 100) * 100) / 100;
      const tax2 = (S.tax_rate_2 || 0) > 0 ? Math.round((taxable - base - tax1) * 100) / 100 : 0;
      const tax = Math.round((tax1 + tax2) * 100) / 100;
      return { sub, disc, tax, tax1, tax2, total: Math.round((sub - disc) * 100) / 100 };
    }
    const tax1 = Math.round(taxable * (S.tax_rate / 100) * 100) / 100;
    const tax2 = Math.round(taxable * ((S.tax_rate_2 || 0) / 100) * 100) / 100;
    const tax = Math.round((tax1 + tax2) * 100) / 100;
    return { sub, disc, tax, tax1, tax2, total: Math.round((sub - disc + tax) * 100) / 100 };
  };
  const taxRows = (t) => {
    if (taxInclusive) {
      const row = (label, rate, amt) => `<tr><td>dont ${esc(label)} (${esc(rate)} %) incluse</td><td class="right">${money(amt)}</td></tr>`;
      return (S.tax_rate_2 || 0) > 0
        ? row(S.tax_label || 'Tax 1', S.tax_rate, t.tax1) + row(S.tax_label_2 || 'Tax 2', S.tax_rate_2, t.tax2)
        : row(S.tax_label || 'Tax', S.tax_rate, t.tax);
    }
    return ((S.tax_rate_2 || 0) > 0
      ? `<tr><td>${esc(S.tax_label || 'Tax 1')} (${esc(S.tax_rate)}%)</td><td class="right">${money(t.tax1)}</td></tr><tr><td>${esc(S.tax_label_2 || 'Tax 2')} (${esc(S.tax_rate_2)}%)</td><td class="right">${money(t.tax2)}</td></tr>`
      : `<tr><td>${esc(S.tax_label || 'Tax')} (${esc(S.tax_rate)}%)</td><td class="right">${money(t.tax)}</td></tr>`);
  };
  const drawTotals = () => {
    const t = totals();
    const box = $('#tot'); if (!box) return;
    box.innerHTML = `<tr><td>Subtotal</td><td class="right">${money(t.sub)}</td></tr><tr><td>Discount</td><td class="right">−${money(t.disc)}</td></tr>${taxRows(t)}<tr class="grand"><td>Total</td><td class="right">${money(t.total)}</td></tr>`;
  };
  // Inputs update the cart and totals on every keystroke without rebuilding the buttons,
  // so a click on Cash/Card right after typing is never lost.
  const draw = () => {
    $('#cart').innerHTML = cart.length ? `<table>${cart.map((l, i) => `<tr><td><input type="text" value="${esc(l.description)}" data-d="${i}" aria-label="Description" placeholder="Modèle du téléphone…"></td><td style="width:70px"><input type="number" min="1" step="1" value="${esc(l.qty)}" data-q="${i}" aria-label="Quantity"></td><td style="width:96px"><input type="number" min="0" step="0.01" value="${esc(l.unit_price)}" data-p="${i}" aria-label="Price"></td><td><button class="btn sm danger" data-x="${i}" aria-label="Remove">✕</button></td></tr>`).join('')}</table>
      <div class="row" style="margin-top:8px"><label for="disc" style="margin:0">Discount</label><input type="number" min="0" step="0.01" id="disc" value="${discount || ''}" style="width:110px"></div>
      <div class="row" style="margin-top:8px"><label class="check" style="margin:0"><input type="checkbox" id="taxincl" ${taxInclusive ? 'checked' : ''}> Taxes incluses</label></div>
      <table class="totals" id="tot" style="margin-top:8px"></table>
      <div class="row" style="margin-top:10px">${['cash', 'card', 'transfer'].map((mth) => `<button class="btn primary" data-pay="${mth}">${mth[0].toUpperCase() + mth.slice(1)}</button>`).join('')}<button class="btn" data-pay="">Save unpaid</button><button class="btn danger" id="clear">Clear</button></div>`
      : '<div class="muted">Cart is empty. Tap a product or scan a barcode.</div>';
    drawTotals();
    $$('[data-q]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.q].qty = Math.max(0, Number(x.value) || 0); drawTotals(); }));
    $$('[data-p]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.p].unit_price = Math.max(0, Number(x.value) || 0); drawTotals(); }));
    $$('[data-d]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.d].description = x.value; }));
    $$('[data-x]', el).forEach((x) => (x.onclick = () => { cart.splice(Number(x.dataset.x), 1); draw(); }));
    if ($('#disc')) $('#disc').oninput = (e) => { discount = Math.max(0, Number(e.target.value) || 0); drawTotals(); };
    if ($('#taxincl')) $('#taxincl').onchange = (e) => { taxInclusive = e.target.checked; drawTotals(); };
    if ($('#clear')) $('#clear').onclick = () => { cart.length = 0; discount = 0; taxInclusive = false; draw(); };
    $$('[data-pay]', el).forEach((b) => (b.onclick = act(async () => {
      const lines = cart.filter((l) => l.qty > 0);
      if (!lines.length) throw new Error('Cart is empty');
      const method = b.dataset.pay; let reference = '';
      const total = totals().total;
      if (method === 'cash') { const given = prompt(`Total ${money(total)} — cash received?`, total.toFixed(2)); if (given === null) return; if (Number(given) < total) throw new Error('Cash received is less than the total — use "Save unpaid" and take a partial payment on the invoice.'); const ch = Number(given) - total; if (ch > 0.004) alert(`Change due: ${money(ch)}`); }
      if (method === 'card') { const ref = prompt('Card reference / last 4 (optional)'); if (ref === null) return; reference = ref; }
      const inv = await POST('/invoices', { customer_id: customer?.id || null, lines, discount, tax_inclusive: taxInclusive, payments: method ? [{ method, reference }] : [] });
      toast('Sale ' + inv.number + ' saved'); location.hash = '#/invoices/' + inv.id;
    })));
  };
  const showCust = (c) => { customer = c; $('#cust').innerHTML = c ? `<div class="row" style="justify-content:space-between"><span><b>${esc(c.first_name)} ${esc(c.last_name)}</b> <span class="muted">${esc(c.phone)}</span></span><button class="btn sm" id="rmc">✕</button></div>` : '<button class="btn sm" id="addc">+ Attach customer</button>';
    if ($('#rmc')) $('#rmc').onclick = () => showCust(null);
    if ($('#addc')) $('#addc').onclick = () => { const m = modal('<h2>Customer</h2><div id="pk"></div>'); customerPicker($('#pk', m), (c2) => { closeModal(); showCust(c2); }); };
  };
  $('#q').oninput = tiles;
  $('#q').onkeydown = (e) => { if (e.key === 'Enter') { const code = e.target.value.trim(); const hit = items.find((i) => i.barcode === code || i.sku === code); if (hit) { add(hit); e.target.value = ''; tiles(); } } };
  showCust(null); drawSecs(); tiles(); draw();
}

// ------------------------------------------------------------------ invoices
async function pageInvoices(el) {
  el.innerHTML = pageTop('Invoices', '<a class="btn primary" href="#/pos">New sale</a>') + `<div class="card"><div class="row"><input class="grow" id="q" placeholder="Search number or customer…">${sel('status', [['', 'All'], 'unpaid', 'partial', 'paid', 'void'], '')}<input type="date" id="from"><input type="date" id="to"></div><div id="res" style="margin-top:10px"></div></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#q').value, status: $('[name=status]', el).value, from: $('#from').value, to: $('#to').value });
    const rows = await GET('/invoices?' + qs);
    $('#res').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Status</th><th class="right">Total</th><th class="right">Balance</th></tr>${rows.map((i) => `<tr class="click" data-href="#/invoices/${i.id}"><td class="mono">${esc(i.number)}</td><td>${esc(i.customer_name || 'Walk-in')}</td><td>${dt(i.created_at)}</td><td>${statusPill(i.status)}</td><td class="right">${money(i.total)}</td><td class="right">${i.status === 'void' ? '—' : money(i.total - i.paid)}</td></tr>`).join('')}</table></div>` : '<div class="empty">No invoices.</div>';
    bindRows(el);
  };
  let t; $$('input,select', el).forEach((x) => (x.oninput = () => { clearTimeout(t); t = setTimeout(load, 200); })); load();
}
async function pageInvoice(el, id) {
  const i = await GET('/invoices/' + id);
  // On a tax-inclusive sale the taxes are inside the prices: show them as "dont … incluse".
  const taxLbl = (l) => i.tax_inclusive ? `dont ${l} incluse` : l;
  const taxBlock = (i.tax2 || 0) > 0
    ? `<tr><td>${esc(taxLbl(S.tax_label || 'Tax 1'))}</td><td class="right">${money(i.tax1)}</td></tr><tr><td>${esc(taxLbl(S.tax_label_2 || 'Tax 2'))}</td><td class="right">${money(i.tax2)}</td></tr>`
    : `<tr><td>${esc(i.tax_inclusive ? taxLbl(S.tax_label || 'Tax') : 'Tax')}</td><td class="right">${money(i.tax)}</td></tr>`;
  const doc = () => `<div class="doc">${docHead(i.status === 'paid' ? 'Receipt' : 'Invoice', i.number, i.created_at)}
    <p><b>Bill to:</b> ${esc(i.customer_name || 'Walk-in customer')}<br>${esc(i.customer_phone || '')} ${esc(i.customer_email || '')}${i.ticket_number ? `<br><b>Repair ticket:</b> ${esc(i.ticket_number)} · Warranty ${esc(i.warranty_days)} days` : ''}</p>
    <table><tr><th>Description</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th style="text-align:right">Amount</th></tr>${i.lines.map((l) => `<tr><td>${esc(l.description)}</td><td style="text-align:right">${l.qty}</td><td style="text-align:right">${money(l.unit_price)}</td><td style="text-align:right">${money(l.qty * l.unit_price)}</td></tr>`).join('')}</table>
    <table class="totals" style="width:280px;margin-left:auto;margin-top:8px"><tr><td>Subtotal</td><td class="right">${money(i.subtotal)}</td></tr>${i.discount ? `<tr><td>Discount</td><td class="right">−${money(i.discount)}</td></tr>` : ''}${taxBlock}<tr class="grand"><td>Total</td><td class="right">${money(i.total)}</td></tr><tr><td>Paid</td><td class="right">${money(i.paid)}</td></tr><tr><td><b>Balance</b></td><td class="right"><b>${money(i.balance)}</b></td></tr>${i.overpaid ? `<tr><td colspan="2" class="small">Deposit exceeded the total by ${money(i.overpaid)} — added to the customer's store credit.</td></tr>` : ''}</table>
    ${i.payments.length ? `<p class="small">Payments: ${i.payments.map((p) => `${esc(p.method)} ${money(p.amount)} (${dt(p.created_at)})`).join('; ')}</p>` : ''}<p class="small">${esc(S.terms)}</p></div>`;
  const receiptDoc = () => invoiceReceiptHTML(i, S);
  el.innerHTML = pageTop(`Invoice <span class="mono">${esc(i.number)}</span> ${statusPill(i.status)}`, `<button class="btn" id="printdoc">Print</button><button class="btn" id="printreceipt">Print 80mm receipt</button>${i.balance > 0 && i.status !== 'void' ? '<button class="btn primary" id="pay">Take payment</button>' : ''}${isRole('manager') && i.status !== 'void' ? '<button class="btn danger" id="void">Void</button>' : ''}`) + `<div class="card">${doc()}</div>`;
  $('#printdoc').onclick = () => printHTML(doc());
  $('#printreceipt').onclick = () => printHTML(receiptDoc(), 'receipt');
  if ($('#void')) $('#void').onclick = act(async () => { if (!confirm('Void this invoice? Stock from retail lines is returned.')) return; await POST(`/invoices/${i.id}/void`); pageInvoice(el, id); });
  if ($('#pay')) $('#pay').onclick = () => {
    const m = modal(`<h2>Take payment</h2><form id="pf">${field('Amount', inp('amount', i.balance, 'type="number" step="0.01" required autofocus'))}${field('Method', sel('method', [['cash', 'Cash'], ['card', 'Card'], ['transfer', 'Bank transfer'], ['store_credit', 'Store credit'], ['other', 'Other']], 'cash'))}${field('Reference', inp('reference'))}<button class="btn primary">Record payment</button></form>`);
    $('#pf', m).onsubmit = act(async (e) => { await POST(`/invoices/${i.id}/payments`, form(e.target)); closeModal(); toast('Payment recorded'); pageInvoice(el, id); });
  };
}

// ------------------------------------------------------------------ purchase orders + Parts4Cells
async function pagePOs(el) {
  const [pos, reorder] = await Promise.all([GET('/purchase-orders'), GET('/parts-order-list')]);
  el.innerHTML = pageTop('Purchase orders', '<button class="btn primary" id="new">+ New PO</button>') + `
  ${reorder.length || S.p4c_enabled ? `<div class="card ${S.p4c_enabled ? 'p4c' : ''}" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">${S.p4c_enabled ? 'Reorder from Parts4Cells' : 'Reorder low-stock parts'}</h2><div class="small muted">${reorder.length} item${reorder.length === 1 ? '' : 's'} at or below the low-stock level.${S.p4c_enabled ? ' Wholesale phone parts, shipped from Houston, TX.' : ''}</div></div>
    ${reorder.length ? '<div class="row"><button class="btn" id="csv">Download order list</button><button class="btn primary" id="mkpo">Create PO for all</button></div>' : ''}</div>
    ${reorder.length ? `<table style="margin-top:10px"><tr><th>Item</th><th class="right">Stock</th><th class="right">Suggested qty</th><th></th></tr>${reorder.map((r) => `<tr><td>${esc(r.name)}<div class="small muted mono">${esc(r.supplier_sku || r.sku)}</div></td><td class="right">${r.stock} / ${r.min_stock}</td><td class="right"><b>${r.suggested_qty}</b></td><td class="right">${r.parts4cells_url ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(r.parts4cells_url)}">Find on Parts4Cells ↗</a>` : esc(r.supplier || '')}</td></tr>`).join('')}</table>` : ''}</div>` : ''}
  <div class="card">${pos.length ? `<table><tr><th>PO</th><th>Supplier</th><th>Status</th><th>Created</th><th class="right">Lines</th><th class="right">Total</th></tr>${pos.map((p) => `<tr class="click" data-href="#/purchase-orders/${p.id}"><td class="mono">${esc(p.number)}</td><td>${esc(p.supplier)}</td><td>${statusPill(p.status)}</td><td>${d(p.created_at)}</td><td class="right">${p.line_count}</td><td class="right">${money(p.total)}</td></tr>`).join('')}</table>` : '<div class="empty">No purchase orders yet.</div>'}</div>`;
  bindRows(el);
  if ($('#csv')) $('#csv').onclick = () => {
    const csv = [`name,sku,supplier_sku,in_stock,order_qty${S.p4c_enabled ? ',parts4cells_link' : ''}`, ...reorder.map((r) => [r.name, r.sku, r.supplier_sku, r.stock, r.suggested_qty, ...(S.p4c_enabled ? [r.parts4cells_url] : [])].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `${S.p4c_enabled ? 'parts4cells-' : ''}order-${today()}.csv`; a.click();
  };
  if ($('#mkpo')) $('#mkpo').onclick = act(async () => { const po = await POST('/purchase-orders', { supplier: S.p4c_enabled ? 'Parts4Cells' : '', lines: reorder.map((r) => ({ item_id: r.item_id, qty: r.suggested_qty })) }); location.hash = '#/purchase-orders/' + po.id; });
  $('#new').onclick = async () => {
    const lines = [];
    const all = (await GET('/items')).filter((i) => i.kind !== 'service');
    const m = modal(`<h2>New purchase order</h2>${field('Supplier', inp('supplier', S.p4c_enabled ? 'Parts4Cells' : '', 'id="sup" list="sup2" placeholder="Supplier name"'))}<datalist id="sup2">${S.p4c_enabled ? '<option value="Parts4Cells">' : ''}</datalist>
      <div class="row"><input class="grow" id="iq" placeholder="Search parts to add…"></div><div id="ir"></div><div class="hr"></div><div id="ls"></div>
      <div class="row" style="margin-top:8px"><button class="btn primary" id="save">Create PO</button></div>`, { wide: true });
    const draw = () => {
      $('#ls', m).innerHTML = lines.length ? `<table>${lines.map((l, i) => `<tr><td>${esc(l.name)}</td><td style="width:80px"><input type="number" min="1" value="${l.qty}" data-q="${i}"></td><td style="width:100px"><input type="number" step="0.01" value="${l.unit_cost}" data-c="${i}"></td><td><button class="btn sm danger" data-r="${i}">✕</button></td></tr>`).join('')}</table>` : '<div class="muted small">No items yet.</div>';
      $$('[data-q]', m).forEach((x) => (x.onchange = () => (lines[x.dataset.q].qty = Number(x.value))));
      $$('[data-c]', m).forEach((x) => (x.onchange = () => (lines[x.dataset.c].unit_cost = Number(x.value))));
      $$('[data-r]', m).forEach((x) => (x.onclick = () => { lines.splice(x.dataset.r, 1); draw(); }));
    };
    $('#iq', m).oninput = (e) => {
      const q = e.target.value.toLowerCase();
      const hits = q ? all.filter((i) => `${i.name} ${i.sku} ${i.supplier_sku}`.toLowerCase().includes(q)).slice(0, 8) : [];
      $('#ir', m).innerHTML = hits.map((i) => `<div class="row" style="justify-content:space-between;padding:4px 0"><span>${esc(i.name)} <span class="muted small">${i.stock} in stock</span></span><button class="btn sm" data-a="${i.id}">Add</button></div>`).join('');
      $$('[data-a]', m).forEach((b) => (b.onclick = () => { const i = all.find((x) => x.id == b.dataset.a); lines.push({ item_id: i.id, name: i.name, qty: Math.max(1, i.min_stock * 2 - i.stock), unit_cost: i.cost }); draw(); }));
    };
    $('#save', m).onclick = act(async () => { if (!lines.length) throw new Error('Add at least one item'); const po = await POST('/purchase-orders', { supplier: $('#sup', m).value, lines }); closeModal(); location.hash = '#/purchase-orders/' + po.id; });
    draw();
  };
}
async function pagePO(el, id) {
  const p = await GET('/purchase-orders/' + id);
  el.innerHTML = pageTop(`PO <span class="mono">${esc(p.number)}</span> ${statusPill(p.status)}`, `${p.status === 'draft' ? '<button class="btn" id="ord">Mark ordered</button>' : ''}${['draft', 'ordered', 'partial'].includes(p.status) ? '<button class="btn primary" id="rcv">Receive</button>' : ''}<button class="btn" id="printdoc">Print</button>`) + `
    <div class="card"><div class="muted">Supplier: <b>${esc(p.supplier)}</b> · Created ${d(p.created_at)}</div>
    <table style="margin-top:10px"><tr><th>Item</th><th>Supplier SKU</th><th class="right">Ordered</th><th class="right">Received</th><th class="right">Unit cost</th><th class="right">Amount</th></tr>${p.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="mono">${esc(l.supplier_sku)}</td><td class="right">${l.qty}</td><td class="right">${l.received_qty}</td><td class="right">${money(l.unit_cost)}</td><td class="right">${money(l.qty * l.unit_cost)}</td></tr>`).join('')}
    <tr><td colspan="5"><b>Total</b></td><td class="right"><b>${money(p.total)}</b></td></tr></table></div>`;
  if ($('#ord')) $('#ord').onclick = act(async () => { await POST(`/purchase-orders/${id}/status`, { status: 'ordered' }); pagePO(el, id); });
  if ($('#rcv')) $('#rcv').onclick = () => {
    const m = modal(`<h2>Receive items</h2><form id="rf"><table>${p.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="muted right">${l.received_qty}/${l.qty}</td><td style="width:90px"><input type="number" data-l="${l.id}" value="${l.qty - l.received_qty}" min="0"></td></tr>`).join('')}</table><div style="margin-top:10px"><button class="btn primary">Receive into stock</button></div></form>`);
    $('#rf', m).onsubmit = act(async () => { await POST(`/purchase-orders/${id}/receive`, { lines: $$('[data-l]', m).map((x) => ({ line_id: Number(x.dataset.l), qty: Number(x.value) })).filter((x) => x.qty) }); closeModal(); toast('Stock updated'); pagePO(el, id); });
  };
  $('#printdoc').onclick = () => printHTML(`<div class="doc">${docHead('Purchase order', p.number, p.created_at)}<p><b>Supplier:</b> ${esc(p.supplier)}</p><table><tr><th>Item</th><th>Supplier SKU</th><th>Qty</th><th>Unit</th></tr>${p.lines.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.supplier_sku)}</td><td>${l.qty}</td><td>${money(l.unit_cost)}</td></tr>`).join('')}</table><p><b>Total ${money(p.total)}</b></p></div>`);
}

// ------------------------------------------------------------------ appointments
async function pageAppointments(el) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const from = localDate(start);
  const to = localDate(start, 13);
  const rows = await GET(`/appointments?from=${from}&to=${to}`);
  const days = [...Array(14)].map((_, i) => localDate(start, i));
  el.innerHTML = pageTop('Appointments', '<button class="btn primary" id="new">+ Book appointment</button>') + `<div class="grid g2">${days.map((day) => { const list = rows.filter((a) => a.starts_at.slice(0, 10) === day); return `<div class="card"><h3>${new Date(day + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</h3>${list.map((a) => `<div class="note row" style="justify-content:space-between;${a.status === 'done' ? 'opacity:.55' : ''}"><div>${a.status === 'done' ? '<span class="pill ok">done</span> ' : ''}<b>${esc(a.starts_at.slice(11, 16))}</b> ${esc(a.title)} ${a.source === 'ai' ? '<span class="pill brand">AI</span>' : ''}<div class="small muted">${esc(a.customer_name || '')} ${esc(a.customer_phone || '')} ${esc(a.notes)}</div></div><div class="row">${a.status === 'done' ? '' : `<button class="btn sm" data-done="${a.id}">Done</button>`}<button class="btn sm danger" data-cx="${a.id}">✕</button></div></div>`).join('') || '<div class="muted small">—</div>'}</div>`; }).join('')}</div>`;
  $$('[data-done]', el).forEach((b) => (b.onclick = act(async () => { await PUT('/appointments/' + b.dataset.done, { status: 'done' }); toast('Marked done'); pageAppointments(el); })));
  $$('[data-cx]', el).forEach((b) => (b.onclick = act(async () => { await PUT('/appointments/' + b.dataset.cx, { status: 'cancelled' }); pageAppointments(el); })));
  $('#new').onclick = () => {
    const m = modal(`<h2>Book appointment</h2><form id="af"><div class="grid g2">${field('Date', inp('date', from, 'type="date" required'))}${field('Time', inp('time', '10:00', 'type="time" required'))}${field('Customer name', inp('name', '', 'required autofocus'))}${field('Phone', inp('phone', '', 'type="tel"'))}${field('Minutes', inp('minutes', 30, 'type="number"'))}${field('What for', inp('title', '', 'required placeholder="iPhone 13 screen"'))}</div>${field('Notes', '<textarea name="notes"></textarea>')}<button class="btn primary">Book</button></form>`);
    $('#af', m).onsubmit = act(async (e) => { const f = form(e.target); await POST('/appointments', { ...f, starts_at: `${f.date}T${f.time}` }); closeModal(); pageAppointments(el); });
  };
}

// ------------------------------------------------------------------ reports
async function pageReports(el) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const r = await GET('/reports?' + q);
  const max = Math.max(1, ...r.daily.map((x) => x.revenue));
  el.innerHTML = pageTop('Reports', `<form class="row" id="rf"><input type="date" name="from" value="${esc(r.from)}"><input type="date" name="to" value="${esc(r.to)}"><button class="btn">Apply</button><button type="button" class="btn" id="csv">Export CSV</button></form>`) + `
  <div class="grid g4"><div class="card stat"><div class="n">${money(r.sales.revenue)}</div><div class="l">Revenue (incl. tax)</div></div><div class="card stat"><div class="n">${money(r.sales.gross_profit)}</div><div class="l">Gross profit</div></div>
    <div class="card stat"><div class="n">${r.tickets_closed}<span class="muted" style="font-size:14px"> / ${r.tickets_created}</span></div><div class="l">Tickets closed / created</div></div><div class="card stat"><div class="n">${money(r.inventory_value)}</div><div class="l">Inventory value (cost)</div></div></div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Daily sales</h2>${r.daily.map((x) => `<div class="row small" style="margin:3px 0"><span style="width:84px">${d(x.day)}</span><div class="grow"><div class="bar" style="width:${(x.revenue / max) * 100}%"></div></div><span style="width:80px" class="right">${money(x.revenue)}</span></div>`).join('') || '<div class="muted">No sales in range.</div>'}</div>
    <div class="card"><h2>Payments by method</h2><table>${r.payments_by_method.map((p) => `<tr><td>${esc(p.method)}</td><td class="right">${money(p.amount)}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table>
      <h2 style="margin-top:14px">Summary</h2><table><tr><td>Invoices</td><td class="right">${r.sales.invoices}</td></tr><tr><td>Tax collected</td><td class="right">${money(r.sales.tax)}</td></tr>${(r.sales.tax2 || 0) > 0 ? `<tr><td>&nbsp;&nbsp;${esc(S.tax_label || 'Tax 1')}</td><td class="right">${money(r.sales.tax1)}</td></tr><tr><td>&nbsp;&nbsp;${esc(S.tax_label_2 || 'Tax 2')}</td><td class="right">${money(r.sales.tax2)}</td></tr>` : ''}<tr><td>Cost of goods</td><td class="right">${money(r.sales.cogs)}</td></tr><tr><td>Outstanding balances</td><td class="right">${money(r.sales.outstanding)}</td></tr></table></div>
    <div class="card"><h2>Top devices repaired</h2><table>${r.top_repairs.map((x) => `<tr><td>${esc(x.device)}</td><td class="right">${x.n}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</table></div>
    <div class="card"><h2>Top sellers</h2><table>${r.top_items.map((x) => `<tr><td>${esc(x.description)}</td><td class="right">${x.qty}</td><td class="right">${money(x.revenue)}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</table></div>
    <div class="card"><h2>Open tickets by status</h2><table>${r.tickets_by_status.filter((x) => !S.closed_statuses.includes(x.status)).map((x) => `<tr><td>${statusPill(x.status)}</td><td class="right">${x.n}</td></tr>`).join('')}</table>
      ${r.deposits_held ? `<p class="small muted" style="margin-bottom:0">Deposits held on open tickets: <b>${money(r.deposits_held)}</b></p>` : ''}</div>
  </div>
  <div class="card" style="margin-top:14px"><h2>Profit by repair type</h2>${r.by_repair_type.length ? `<div class="table-wrap"><table><tr><th>Repair type</th><th class="right">Jobs</th><th class="right">Revenue</th><th class="right">Parts cost</th><th class="right">Profit</th><th class="right">Per job</th><th class="right">Margin</th></tr>
    ${r.by_repair_type.map((x) => `<tr><td>${esc(x.repair_type)}</td><td class="right">${x.jobs}</td><td class="right">${money(x.revenue)}</td><td class="right">${money(x.cost)}</td><td class="right"><b>${money(x.profit)}</b></td><td class="right">${money(x.profit_per_job)}</td><td class="right">${x.margin_pct}%</td></tr>`).join('')}</table></div>` : '<div class="muted">No invoiced repairs in this range. Set a repair type on tickets to see this breakdown.</div>'}
    <p class="small muted" style="margin-bottom:0">Revenue is before tax and after discounts, from invoiced repair tickets.</p></div>
  <div class="card" style="margin-top:14px"><h2>Technicians</h2>${r.by_technician.length ? `<div class="table-wrap"><table><tr><th>Technician</th><th class="right">Closed</th><th class="right">Hours logged</th><th class="right">Revenue</th><th class="right">Profit</th><th class="right">Revenue / hour</th><th class="right">Commission</th></tr>
    ${r.by_technician.map((x) => `<tr><td>${esc(x.tech)}</td><td class="right">${x.closed}</td><td class="right">${x.hours}</td><td class="right">${money(x.revenue)}</td><td class="right">${money(x.profit)}</td><td class="right">${x.hours ? money(x.revenue / x.hours) : '—'}</td><td class="right">${x.commission_rate ? `<b>${money(x.commission)}</b> <span class="small muted">(${x.commission_rate}% of ${esc(x.commission_basis)})</span>` : '<span class="muted small">no rate set</span>'}</td></tr>`).join('')}</table></div>` : '<div class="muted">—</div>'}
    <p class="small muted" style="margin-bottom:0">Set commission rates in Settings → Users, and choose profit or revenue as the basis in Settings → Tickets.</p></div>`;
  $('#rf').onsubmit = (e) => { e.preventDefault(); location.hash = '#/reports?' + new URLSearchParams(form(e.target)); };
  $('#csv').onclick = () => { const q2 = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`; const csv = ['day,invoices,revenue', ...r.daily.map((x) => `${x.day},${x.invoices},${Number(x.revenue).toFixed(2)}`), '', 'repair_type,jobs,revenue,parts_cost,profit,margin_pct', ...r.by_repair_type.map((x) => [x.repair_type, x.jobs, x.revenue, x.cost, x.profit, x.margin_pct].map(q2).join(',')), '', 'technician,closed,hours,revenue,profit,commission', ...r.by_technician.map((x) => [x.tech, x.closed, x.hours, x.revenue, x.profit, x.commission].map(q2).join(','))].join('\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `sales-${r.from}-${r.to}.csv`; a.click(); };
}

// ------------------------------------------------------------------ settings
async function pageSettings(el, tab = 'store') {
  const tabs = [['store', 'Store'], ['tickets', 'Tickets'], ['users', 'Users'], ['ai', 'AI & API'], ['integrations', 'Webhooks'], ['parts', 'Parts4Cells']];
  el.innerHTML = pageTop('Settings') + `<div class="tabs">${tabs.map(([k, l]) => `<a href="#/settings/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div><div id="tab"></div>`;
  const t = $('#tab');
  const saveForm = (f, fields) => act(async (e) => { const v = form(e.target); const patch = {}; for (const k of fields) patch[k] = v[k]; S = await PUT('/settings', patch); refreshLogo(); toast('Saved'); });
  if (tab === 'store') {
    t.innerHTML = `<form class="card" id="sf"><div class="grid g2">${field('Store name', inp('store_name', S.store_name))}${field('Phone', inp('store_phone', S.store_phone))}${field('Email', inp('store_email', S.store_email))}${field('Address', inp('store_address', S.store_address))}${field('Hours', inp('store_hours', S.store_hours))}${field('Currency (ISO code)', inp('currency', S.currency))}${field('Tax 1 %', inp('tax_rate', S.tax_rate, 'type="number" step="0.001" min="0"'))}${field('Tax 1 label', inp('tax_label', S.tax_label || 'Tax'))}${field('Tax 2 % (0 to disable)', inp('tax_rate_2', S.tax_rate_2 || 0, 'type="number" step="0.001" min="0"'))}${field('Tax 2 label', inp('tax_label_2', S.tax_label_2 || 'Tax 2'))}${field('Time zone (for reports and “today”)', inp('timezone', S.timezone, 'list="tzs" placeholder="America/Chicago"') + `<datalist id="tzs">${(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).map((z) => `<option value="${z}">`).join('')}</datalist>`)}${field('Public URL (for tracking links)', inp('public_url', S.public_url, 'placeholder="https://repairs.myshop.com"'))}</div>
      ${field('Terms & conditions (shown at signature and on receipts)', `<textarea name="terms">${esc(S.terms)}</textarea>`)}
      ${field('Point-of-sale sections (one per line — shown as buttons above the products)', `<textarea name="pos_sections" rows="5">${esc((S.pos_sections || []).join('\n'))}</textarea>`)}<button class="btn primary">Save</button></form>`;
    $('#sf').onsubmit = act(async (e) => { const v = form(e.target); const lines = v.pos_sections.split('\n').map((x) => x.trim()).filter(Boolean); S = await PUT('/settings', { store_name: v.store_name, store_phone: v.store_phone, store_email: v.store_email, store_address: v.store_address, store_hours: v.store_hours, currency: v.currency, tax_rate: v.tax_rate, tax_rate_2: v.tax_rate_2, tax_label: v.tax_label, tax_label_2: v.tax_label_2, timezone: v.timezone, public_url: v.public_url, terms: v.terms, pos_sections: lines }); refreshLogo(); toast('Saved'); });
  }
  if (tab === 'tickets') {
    t.innerHTML = `<form class="card" id="sf"><div class="grid g2">${field('Ticket prefix', inp('ticket_prefix', S.ticket_prefix))}${field('Invoice prefix', inp('invoice_prefix', S.invoice_prefix))}${field('Default warranty (days)', inp('default_warranty_days', S.default_warranty_days, 'type="number"'))}${field('Diagnostic fee', inp('diagnostic_fee', S.diagnostic_fee, 'type="number" step="0.01"'))}</div>
      ${field('Statuses (one per line, in workflow order)', `<textarea name="ticket_statuses" rows="8">${esc(S.ticket_statuses.join('\n'))}</textarea>`)}
      ${field('Closed statuses (one per line)', `<textarea name="closed_statuses">${esc(S.closed_statuses.join('\n'))}</textarea>`)}
      ${field('Notify customer when status becomes (one per line)', `<textarea name="notify_statuses">${esc(S.notify_statuses.join('\n'))}</textarea>`)}
      ${field('Device checklist items (one per line)', `<textarea name="checklist" rows="8">${esc(S.checklist.join('\n'))}</textarea>`)}
      <div class="grid g2">${field('Repair types (one per line — used for profit reports)', `<textarea name="repair_types" rows="8">${esc((S.repair_types || []).join('\n'))}</textarea>`)}
      ${field('Extra ticket fields (one per line, e.g. VIN, Mileage, Color)', `<textarea name="ticket_custom_fields" rows="8" placeholder="VIN\nMileage\nColor">${esc((S.ticket_custom_fields || []).join('\n'))}</textarea>`)}</div>
      ${field('Technician commission is a % of', sel('commission_basis', [['profit', 'Profit (repair revenue − parts cost)'], ['revenue', 'Revenue (before tax)']], S.commission_basis))}
      <p class="small muted">Email/SMS notifications are sent when SMTP or Twilio settings are present in the server's environment (see README).</p><button class="btn primary">Save</button></form>`;
    $('#sf').onsubmit = act(async (e) => { const v = form(e.target); const lines = (k) => v[k].split('\n').map((x) => x.trim()).filter(Boolean); S = await PUT('/settings', { ticket_prefix: v.ticket_prefix, invoice_prefix: v.invoice_prefix, default_warranty_days: v.default_warranty_days, diagnostic_fee: v.diagnostic_fee, ticket_statuses: lines('ticket_statuses'), closed_statuses: lines('closed_statuses'), notify_statuses: lines('notify_statuses'), checklist: lines('checklist'), repair_types: lines('repair_types'), ticket_custom_fields: lines('ticket_custom_fields'), commission_basis: v.commission_basis }); toast('Saved'); });
  }
  if (tab === 'users') {
    const users = await GET('/users');
    t.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Team</h2><button class="btn primary" id="nu">+ Add user</button></div><table><tr><th>Name</th><th>Email</th><th>Role</th><th class="right">Commission</th><th>Status</th><th></th></tr>${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td class="right">${u.commission_rate ? u.commission_rate + '%' : '—'}</td><td>${u.active ? '<span class="pill ok">active</span>' : '<span class="pill">disabled</span>'}</td><td class="right"><button class="btn sm" data-u="${u.id}">Edit</button></td></tr>`).join('')}</table>
      <p class="small muted">Roles: <b>tech</b> – tickets, customers, POS · <b>manager</b> – plus inventory, purchasing, reports, voids · <b>admin</b> – plus settings, users, API keys. No per-seat limits.</p></div>`;
    const edit = (u) => { const m = modal(`<h2>${u ? 'Edit' : 'Add'} user</h2><form id="uf">${field('Name', inp('name', u?.name, 'required autofocus'))}${field('Email', inp('email', u?.email, 'type="email" required'))}${field('Role', sel('role', ['tech', 'manager', 'admin'], u?.role || 'tech'))}${field(`Commission % (of ${S.commission_basis === 'revenue' ? 'revenue' : 'profit'} on their repairs)`, inp('commission_rate', u?.commission_rate || 0, 'type="number" min="0" max="100" step="0.5"'))}${field(u ? 'New password (leave blank to keep)' : 'Password (8+ characters)', inp('password', '', `type="password" ${u ? '' : 'required minlength="8"'}`))}${u ? `<label class="check" style="margin-bottom:12px"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Active</label>` : ''}<button class="btn primary">Save</button></form>`);
      $('#uf', m).onsubmit = act(async (e) => { const f = form(e.target); if (!f.password) delete f.password; u ? await PUT('/users/' + u.id, f) : await POST('/users', f); closeModal(); pageSettings(el, 'users'); }); };
    $('#nu').onclick = () => edit(null); $$('[data-u]', t).forEach((b) => (b.onclick = () => edit(users.find((u) => u.id == b.dataset.u))));
  }
  if (tab === 'ai') {
    const keys = await GET('/api-keys');
    const base = (S.public_url || location.origin).replace(/\/$/, '');
    t.innerHTML = `<div class="grid g2"><div class="card"><h2>Connect Claude or ChatGPT</h2>
      <p>OpenRepairPOS includes an <b>MCP server</b>, so AI assistants can look up tickets, quote repairs, book appointments, check stock and run reports for you.</p>
      <h3>1. Create a key</h3><p class="small">Create an API key below and copy it (it's shown once).</p>
      <h3>2. Add the connector</h3><div class="small"><b>Claude</b> (claude.ai or desktop): Settings → Connectors → Add custom connector → paste the URL below.<br><b>ChatGPT</b>: Settings → Apps & Connectors → Advanced → Developer mode → Create connector → paste the URL, authentication “No authentication”.<br><b>Claude Code</b>: <span class="mono">claude mcp add --transport http openrepairpos ${esc(base)}/mcp --header "Authorization: Bearer YOUR_KEY"</span></div>
      <div class="code" style="margin-top:8px">${esc(base)}/mcp/YOUR_KEY</div>
      <p class="small muted">Your server must be reachable from the internet over HTTPS for Claude.ai and ChatGPT to connect (see README → Deploy). Treat the URL like a password.</p></div>
      <div class="card"><div class="row" style="justify-content:space-between"><h2>API keys</h2><button class="btn primary" id="nk">+ Create key</button></div><div id="newkey"></div>
      ${keys.length ? `<table><tr><th>Name</th><th>Key</th><th>Last used</th><th></th></tr>${keys.map((k) => `<tr><td>${esc(k.name)}</td><td class="mono">${esc(k.prefix)}…</td><td>${k.last_used_at ? dt(k.last_used_at) : 'never'}</td><td class="right"><button class="btn sm danger" data-k="${k.id}">Revoke</button></td></tr>`).join('')}</table>` : '<div class="muted">No keys yet.</div>'}
      <p class="small muted">The same keys work for the REST API: <span class="mono">Authorization: Bearer orp_…</span> on any <span class="mono">/api/…</span> endpoint.</p></div></div>`;
    $('#nk').onclick = act(async () => { const name = prompt('Name this key (e.g. "Claude", "ChatGPT", "Zapier")', 'Claude'); if (!name) return; const k = await POST('/api-keys', { name }); await pageSettings(el, 'ai'); $('#newkey').innerHTML = `<div class="card p4c" style="margin:10px 0"><b>Copy now — it won't be shown again.</b><div class="code" style="margin-top:6px">MCP URL: ${esc(base)}/mcp/${esc(k.key)}\nKey: ${esc(k.key)}</div><p class="small muted" style="margin:6px 0">Prefer the header form (Authorization: Bearer …) where your AI client supports it — URLs can end up in logs.</p><button class="btn sm" id="cp">Copy MCP URL</button></div>`; $('#cp').onclick = () => navigator.clipboard.writeText(`${base}/mcp/${k.key}`).then(() => toast('Copied')); });
    $$('[data-k]', t).forEach((b) => (b.onclick = act(async () => { if (!confirm('Revoke this key? Connected assistants will stop working.')) return; await DEL('/api-keys/' + b.dataset.k); pageSettings(el, 'ai'); })));
  }
  if (tab === 'integrations') {
    const EVENTS = ['ticket.created', 'ticket.status_changed', 'ticket.deposit', 'invoice.created', 'invoice.paid', 'invoice.voided', 'customer.created', 'appointment.booked', 'stock.low'];
    const hooks = [...(S.webhooks || [])];
    const draw = () => {
      t.innerHTML = `<div class="card"><h2>Webhooks</h2><p>Send events to other apps — Zapier, Make, n8n, Google Sheets, your own scripts or a plugin. OpenRepairPOS POSTs JSON to each URL when the selected events happen.</p>
        ${hooks.map((h, i) => `<div class="card" style="margin-bottom:10px;box-shadow:none"><div class="row"><input class="grow" data-url="${i}" value="${esc(h.url)}" placeholder="https://hooks.zapier.com/…"><button class="btn sm danger" data-del="${i}">Remove</button></div>
          <div class="checks" style="margin-top:8px"><label class="check"><input type="checkbox" data-ev="${i}" value="*" ${(h.events || ['*']).includes('*') ? 'checked' : ''}> All events</label>${EVENTS.map((e) => `<label class="check"><input type="checkbox" data-ev="${i}" value="${e}" ${(h.events || []).includes(e) ? 'checked' : ''}> ${e}</label>`).join('')}</div></div>`).join('') || '<div class="muted" style="margin-bottom:10px">No webhooks yet.</div>'}
        <div class="row"><button class="btn" id="wadd">+ Add webhook</button><button class="btn primary" id="wsave">Save</button><button class="btn" id="wtest">Send test event</button></div>
        <p class="small muted">Each request has a JSON body <span class="mono">{ event, at, data }</span>. Set a <span class="mono">WEBHOOK_SECRET</span> environment variable to sign requests (header <span class="mono">X-OpenRepairPOS-Signature</span>, HMAC-SHA256). For deeper integrations use the REST API or MCP keys from the AI & API tab.</p></div>`;
      const collect = () => hooks.forEach((h, i) => { h.url = $(`[data-url="${i}"]`, t).value.trim(); const ev = $$(`[data-ev="${i}"]:checked`, t).map((x) => x.value); h.events = ev.includes('*') || !ev.length ? ['*'] : ev; });
      $('#wadd', t).onclick = () => { collect(); hooks.push({ url: '', events: ['*'] }); draw(); };
      $$('[data-del]', t).forEach((b) => (b.onclick = () => { collect(); hooks.splice(Number(b.dataset.del), 1); draw(); }));
      $('#wsave', t).onclick = act(async () => { collect(); S = await PUT('/settings', { webhooks: hooks.filter((h) => h.url) }); toast('Webhooks saved'); });
      $('#wtest', t).onclick = act(async () => { await POST('/webhooks/test'); toast('Test event sent to saved webhooks'); });
    };
    draw();
  }
  if (tab === 'parts') {
    t.innerHTML = `<form class="card p4c" id="sf"><h2>Parts4Cells</h2><p>OpenRepairPOS includes reorder links to Parts4Cells, a Houston, Texas wholesaler of phone and tablet replacement parts. Low-stock items get a "Find on Parts4Cells" link and purchase orders suggest Parts4Cells as the supplier. You can still buy from any supplier: just type its name on the purchase order or item.</p>
      ${field('Your Parts4Cells account email (optional, for your reference)', inp('p4c_account_email', S.p4c_account_email, 'type="email"'))}
      <div class="row"><button class="btn primary">Save</button><a class="btn" href="https://parts4cells.com" target="_blank" rel="noopener">Open Parts4Cells ↗</a></div>
      <p class="small muted">Tip: store the Parts4Cells SKU in each item's “Supplier SKU” field for exact matches. Nothing about your shop is sent to Parts4Cells. The links include a tag (utm_source=openrepairpos) so Parts4Cells can see a visit came from OpenRepairPOS; it doesn't identify your shop.</p></form>`;
    $('#sf').onsubmit = saveForm($('#sf'), ['p4c_account_email']);
  }

}

window.closeModal = closeModal;
boot();
