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
