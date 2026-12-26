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
// Today's date (YYYY-MM-DD) in the given IANA time zone. Pure, so it is
// unit-tested: the shop's "today" for reports, not the browser's, because
// the shop and the browser can be in different zones.
function tzToday(at, timeZone) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const v = (t) => p.find((x) => x.type === t).value;
  return `${v('year')}-${v('month')}-${v('day')}`;
}
// Report date ranges: from a shop-local "today" (YYYY-MM-DD) and a shortcut
// name, the {from, to} range the Reports page shows. Pure, so it is
// unit-tested. Day math runs on UTC dates so month/year boundaries and
// daylight-saving changes cannot shift the result by a day.
function reportRange(todayStr, shortcut) {
  const shift = (n) => {
    const [y, m, d] = todayStr.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
    return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
  };
  switch (shortcut) {
    case 'today': return { from: todayStr, to: todayStr };
    case 'yesterday': { const y = shift(-1); return { from: y, to: y }; }
    case 'last7': return { from: shift(-6), to: todayStr };
    case 'month': return { from: `${todayStr.slice(0, 8)}01`, to: todayStr };
    case 'last30': return { from: shift(-29), to: todayStr };
    default: return { from: shift(-29), to: todayStr };
  }
}
// Warranty display: a lifetime warranty is stored as a very large day
// count (36500) so no schema change is needed; it reads "lifetime"
// instead of a day count. Pure, so it is unit-tested.
function warrantyLabel(days) {
  return Number(days) >= 36500 ? 'lifetime' : `${days} days`;
}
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
  ['#/', 'Dashboard', 'tech'], ['#/tickets', 'Tickets', 'tech'], ['#/pos', 'Point of Sale', 'tech'], ['#/customers', 'Customers', 'tech'], ['#/loyalty', 'Fidélité', 'tech'],
  ['#/invoices', 'Invoices', 'tech'], ['#/appointments', 'Appointments', 'tech'], ['#/inventory', 'Inventory', 'tech'],
  ['#/prices', 'Repair Prices', 'tech'], ['#/purchase-orders', 'Purchase Orders', 'manager'], ['#/reports', 'Reports', 'manager'], ['#/settings', 'Settings', 'admin'],
];
const ROUTES = [
  [/^\/$/, pageDashboard], [/^\/tickets$/, pageTickets], [/^\/tickets\/new$/, pageNewTicket], [/^\/tickets\/(\d+)$/, pageTicket],
  [/^\/customers$/, pageCustomers], [/^\/customers\/(\d+)$/, pageCustomer], [/^\/loyalty$/, pageLoyalty], [/^\/inventory$/, pageInventory], [/^\/inventory\/(\d+)$/, pageItem],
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
    <div class="card stat"><div class="n">${money(x.today_revenue)}</div><div class="l">Collected today</div></div>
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

// Loyalty card line: points balance (1 $ avant taxes = 1 point,
// 100 points = 10 $), the redeemable discount when a tranche is ready, and
// the one-time 10% welcome discount while a new card still has it.
function loyaltyLine(c) {
  const points = Math.max(0, Number(c?.loyalty_points ?? c?.loyalty?.points) || 0);
  const redeemable = Math.floor(points / 100) * 10;
  const welcome = !!(c?.loyalty_welcome_available ?? c?.loyalty?.welcome_discount_available);
  return `Fidélité : ${points} points${redeemable > 0 ? ` · <b>Rabais de ${money(redeemable)} disponible</b>` : ''}${welcome ? ' · <b>Rabais de bienvenue de 10 % (max 20 $) disponible</b>' : ''}`;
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

// Does a repair-price row match the device typed in the ticket form? Every
// word the user typed (brand + model) must appear in the row's brand/model,
// ignoring case and accents; one-letter words are ignored. An empty query
// matches everything, so the full list shows until the user starts typing.
function priceMatchesDevice(p, q) {
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = norm(q).split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return true;
  const hay = norm(`${p.brand} ${p.model}`);
  return words.every((w) => hay.includes(w));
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
      ${prices.length ? field('Quick pick from price list', `<select id="pp"><option value="">—</option></select><div class="small muted" id="ppcount"></div>`) : ''}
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
  // Narrow the quick pick to the device typed above: with hundreds of prices
  // in the list, scrolling the whole dropdown to find one model is unusable.
  // The list rebuilds live as the brand or model is typed; a picked price
  // that no longer matches the typed device is cleared with the selection.
  const tf = $('#tf');
  const refreshPrices = () => {
    const pp = $('#pp'); if (!pp) return;
    const q = `${tf.brand.value} ${tf.model.value}`.trim();
    const prev = pp.value;
    const list = prices.filter((p) => priceMatchesDevice(p, q));
    pp.innerHTML = `<option value="">—</option>` + list.map((p) => `<option value="${p.id}">${esc(p.brand)} ${esc(p.model)} – ${esc(p.repair)} (${money(p.price)})</option>`).join('');
    const count = $('#ppcount'); if (count) count.textContent = list.length === prices.length ? `${prices.length} prices — type a brand or model above to narrow down` : (list.length ? `${list.length} price${list.length === 1 ? '' : 's'} for ${q}` : `No prices for ${q}`);
    if (list.some((p) => p.id == prev)) pp.value = prev;
    else { pp.value = ''; delete tf.dataset.price; delete tf.dataset.priceItem; delete tf.dataset.priceDesc; }
  };
  if ($('#pp')) { tf.brand.oninput = refreshPrices; tf.model.oninput = refreshPrices; refreshPrices(); }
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
      ${t.invoice_id ? `<a class="btn primary" href="#/invoices/${t.invoice_id}">View invoice</a>` : `<label class="check" style="margin:0"><input type="checkbox" id="invtaxincl"> Taxes incluses</label><button class="btn primary" id="inv">Create invoice</button>`}`) + `
  <div class="split"><div class="grid">
    <div class="card"><div class="row" style="justify-content:space-between;align-items:flex-start"><div>
      <h2>${esc([t.brand, t.model].join(' ').trim() || t.device_type)}</h2><div class="muted">${esc(t.device_type)} · IMEI/Serial <span class="mono">${esc(t.serial || '—')}</span>${t.passcode ? ` · Passcode <span class="mono">${esc(t.passcode)}</span>` : ''}</div>
      <p>${esc(t.issue)}</p>
      ${t.repair_type ? `<span class="pill brand">${esc(t.repair_type)}</span> ` : ''}${Object.entries(t.custom || {}).map(([k, v]) => `<span class="pill">${esc(k)}: ${esc(v)}</span>`).join(' ')}</div><button class="btn sm" id="edit">Edit</button></div>
      <h3>Pre-repair check</h3><div>${chk(t.pre_checklist)}</div>
      <h3 style="margin-top:10px">Post-repair check</h3><div>${chk(t.post_checklist)} <button class="btn sm" id="post">Record</button></div>
    </div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Parts & labor</h2><div class="row"><button class="btn sm" id="addpart">+ Part</button><button class="btn sm" id="addlabor">+ Labor</button><button class="btn sm primary" id="orderpart">Pièce à commander</button></div></div>
      ${t.invoice_id ? `<div class="small" style="margin:8px 0">Facture ${esc(t.invoice_number || '')} déjà créée : Parts &amp; labor verrouillé. ${isRole('manager') ? '<button class="btn sm danger" id="fixinv">Corriger (annuler la facture)</button>' : ''}</div>` : ''}${t.items.length ? `<table><tr><th>Description</th><th class="right">Qty</th><th class="right">Price</th><th></th></tr>${t.items.map((i) => `<tr><td>${esc(i.description)} <span class="pill">${esc(i.kind)}</span></td><td class="right">${i.qty}</td><td class="right">${money(i.qty * i.unit_price)}</td><td class="right">${t.invoice_id ? '' : `<button class="btn sm danger" data-rm="${i.id}">✕</button>`}</td></tr>`).join('')}
        <tr><td colspan="2"><b id="invtotlbl">Total (before tax)</b></td><td class="right"><b>${money(t.items_total)}</b></td><td></td></tr></table>` : `<div class="muted">No parts or labor yet. Estimate: ${money(t.estimate)}</div>`}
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
      <div style="margin-top:6px">${loyaltyLine(t)}</div>
      <div class="hr"></div><h3>Tracking link</h3><div class="code">${esc(trackUrl)}</div><div class="row" style="margin-top:6px"><button class="btn sm" id="copy">Copy</button><a class="btn sm" target="_blank" href="${esc(trackUrl)}">Open</a></div></div>
    <div class="card"><h2>Terms & signature</h2>${t.signature ? `<img class="sig-img" src="${esc(t.signature)}" alt="signature"><div class="small muted">Accepted ${dt(t.terms_accepted_at)}</div>` : `<p class="small muted">${esc(S.terms)}</p><button class="btn" id="sign">Collect signature</button>`}</div>
    <div class="card small muted">Created ${dt(t.created_at)}<br>Updated ${dt(t.updated_at)}<br>Warranty ${esc(warrantyLabel(t.warranty_days))}</div>
  </div></div>`;
  const reload = () => pageTicket(el, id);
  const upd = (patch) => act(async () => { await PUT('/tickets/' + t.id, patch()); toast('Saved'); reload(); });
  $('[name=status]', el).onchange = (e) => upd(() => ({ status: e.target.value }))();
  $('[name=assigned_to]', el).onchange = (e) => upd(() => ({ assigned_to: e.target.value ? Number(e.target.value) : null }))();
  $('[name=due_date]', el).onchange = (e) => upd(() => ({ due_date: e.target.value }))();
  $('#nf').onsubmit = act(async (e) => { await POST(`/tickets/${t.id}/notes`, form(e.target)); reload(); });
  $('#copy').onclick = () => navigator.clipboard.writeText(trackUrl).then(() => toast('Copied'));
  if ($('#fixinv')) $('#fixinv').onclick = act(async () => { if (!confirm('Annuler la facture ' + (t.invoice_number || '') + ' pour corriger Parts & labor ? Tu pourras refaire la facture après correction.')) return; await POST(`/invoices/${t.invoice_id}/void`); toast('Facture annulée — corrige puis refais la facture'); reload(); });
  $$('[data-rm]', el).forEach((b) => (b.onclick = act(async () => { await DEL(`/tickets/${t.id}/items/${b.dataset.rm}`); reload(); })));
  // Same "Taxes incluses" choice as the POS, off by default: checked means
  // the ticket prices already include TPS/TVQ, extracted on the invoice.
  if ($('#invtaxincl')) $('#invtaxincl').onchange = (e) => { if ($('#invtotlbl')) $('#invtotlbl').textContent = e.target.checked ? 'Total (taxes incluses)' : 'Total (before tax)'; };
  if ($('#inv')) $('#inv').onclick = act(async () => { const inv = await POST(`/tickets/${t.id}/invoice`, { tax_inclusive: !!$('#invtaxincl')?.checked }); toast('Invoice ' + inv.number); location.hash = '#/invoices/' + inv.id; });
  $('#addpart').onclick = () => pickItem(async (item, qty) => { await POST(`/tickets/${t.id}/items`, { item_id: item.id, qty }); reload(); });
  $('#addlabor').onclick = () => {
    const m = modal(`<h2>Add labor</h2><form id="lf">${field('Description', inp('description', 'Labor', 'required autofocus'))}${field('Price', inp('unit_price', '', 'type="number" step="0.01" required'))}<button class="btn primary">Add</button></form>`);
    $('#lf', m).onsubmit = act(async (e) => { await POST(`/tickets/${t.id}/items`, { ...form(e.target), kind: 'labor' }); closeModal(); reload(); });
  };
  $('#orderpart').onclick = () => {
    const m = modal(`<h2>Pièce à commander</h2><form id="opf">
      ${field('Nom de la pièce', inp('name', '', 'required autofocus placeholder="Écran iPhone 13 premium…"'))}
      <div class="grid g2">${field('Quantité', inp('qty', 1, 'type="number" min="1" step="1" required'))}
      ${field('Fournisseur', inp('supplier', 'MobileSentrix', 'list="sup3"'))}</div>
      <datalist id="sup3"><option value="MobileSentrix"><option value="MTech"></datalist>
      ${field('Lien du produit (optionnel)', inp('supplier_url', '', 'type="url" placeholder="https://www.mobilesentrix.ca/…"'))}
      ${field('Coût unitaire (optionnel)', inp('unit_cost', '', 'type="number" step="0.01" min="0"'))}
      <div class="small muted" style="margin-bottom:8px">La pièce part dans la section « Pièces à commander » de Purchase Orders, avec la référence de ce ticket. Le stock entrera seulement à la réception.</div>
      <button class="btn primary">Ajouter à commander</button></form>`);
    $('#opf', m).onsubmit = act(async (e) => { const r = await POST(`/tickets/${t.id}/part-request`, form(e.target)); closeModal(); toast('Pièce ajoutée : ' + r.po.number + ' (' + r.po.supplier + ')'); reload(); });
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
const QR_SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQgAAAEIAQAAAACLjVdSAAABFklEQVR42u2ZSw4DMQhDrd7/zq6agHHUxezHoVI1n6yewAYGfArcE9knsGNd1h+gp/zgKd50Ag3tR4CbCgvMxhXIo7JjX6F51NNYHioS5Us2j0FCZPOQ9C4iQpKqH/KX4xfrL4f1kpzsWBGpH0ShqNyg9CQyP7Z4wHy2XkXyaLMlJKtDKFFPzV3Q2cFYf2H1pi2r0tP9MlFPzV68Kwn1WxtWrFmP5QFrS4VnVDUzP4xKV1DJSKiednkQ1o1l+m2nwvjtVEzo/DJjrQ/9oTxmcaph12Alz7eqHaG5+w+a26Tqqfbrrhy5PI6JBfomw9j5BbYFUorUfTAPHGvlSpXc/Xr3p7Y4ZLK/mIrMDiC3/7jf9++Jv/gCdTs0uJ4euSkAAAAASUVORK5CYII=';
// --- 80mm thermal receipt builders (pure: only esc/money/dt/d) ---
// Shared by the invoice and ticket pages; tested in test/receipt.test.js
// by rendering them with sample data. The receipt is narrow and stacked:
// each line shows the description, then "qty × price" and the amount on
// the next row, with dashed separators. No wide tables.
function taxNumbersLine(S) { const parts = []; if (S.tax_number) parts.push(`${S.tax_label || 'TPS'} : ${S.tax_number}`); if (S.tax_number_2) parts.push(`${S.tax_label_2 || 'TVQ'} : ${S.tax_number_2}`); return parts.join(' · '); }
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
    <div class="r-center"><img src="${LOGO_SRC}" class="r-logo" alt="StationCell">
  <div class="r-tagline">VENTE • RÉPARATION • ÉCHANGE • ACCESSOIRES</div><br>${esc(S.store_address)}<br>${esc(S.store_phone)}${taxNumbersLine(S) ? `<br>${esc(taxNumbersLine(S))}` : ''}</div>
    ${sep}
    <div class="r-center"><b style="font-size:21px">${inv.status === 'paid' ? 'Reçu' : 'Facture'} ${esc(inv.number)}</b><br>${dt(inv.created_at)}</div>
    <div>Client : ${esc(inv.customer_name || 'Walk-in')}</div>
    ${inv.ticket_number ? `<div>Ticket : ${esc(inv.ticket_number)}</div>` : ''}
    ${sep}
    ${inv.lines.map((l) => `<div>${esc(l.description)}</div>${row(`${l.qty} x ${money(l.unit_price)}`, money(l.qty * l.unit_price))}`).join('')}
    ${sep}
    ${row('Sous-total', money(inv.subtotal))}
    ${inv.discount ? row('Rabais', '−' + money(inv.discount)) : ''}
    ${inv.loyalty_credit_used ? row(`Rabais fidélité (${inv.loyalty_points_used} points)`, '−' + money(inv.loyalty_credit_used)) : ''}
    ${inv.loyalty_welcome_used ? row('Rabais de bienvenue 10 %', '−' + money(inv.loyalty_welcome_discount)) : ''}
    ${taxRows}
    <div class="r-row" style="font-size:20px"><b>Total</b><b>${money(inv.total)}</b></div>
    ${row('Payé', money(inv.paid))}
    ${inv.balance > 0 ? row('Solde', money(inv.balance)) : ''}
    ${inv.payments.length ? `<div>Modes : ${inv.payments.map((p) => `${esc(p.method)} ${money(p.amount)}`).join(', ')}</div>` : ''}
    ${sep}
    <div class="r-center">Merci de votre visite !</div>
    ${S.terms ? `<div class="r-terms">${esc(S.terms)}</div>` : ''}
    ${sep}
    <div class="r-center">Laissez-nous un avis !</div>
    <div class="r-stars">★★★★★</div>
    <img src="${QR_SRC}" class="r-qr" alt="QR code avis Google">
    <div class="r-center">Scannez pour laisser un avis</div>
    </div>`;
}
// --- Send invoice by email / text (pure builders, tested) ---
// No server email/SMS account is needed: the buttons open the shop's own
// mail or messaging app with the invoice pre-filled (mailto:/sms: links),
// addressed to the customer on file when there is one. Messages are
// bilingual, French first, like the automatic notifications.
const REVIEW_URL = 'https://g.page/r/CduAfbGO0hauEBM/review';
function invoiceEmailText(inv, S) {
  const store = S.store_name || 'StationCell';
  const address = S.store_address || '4535 rue Wellington, Verdun, Montréal, QC H4G 1W8';
  const phone = S.store_phone || '514-347-1878';
  const taxLines = (fr) => {
    const lbl = (l) => inv.tax_inclusive ? (fr ? `dont ${l} incluse` : `${l} included`) : l;
    return (inv.tax2 || 0) > 0
      ? [`${lbl(S.tax_label || 'TPS')} : ${money(inv.tax1)}`, `${lbl(S.tax_label_2 || 'TVQ')} : ${money(inv.tax2)}`]
      : [`${lbl(S.tax_label || (fr ? 'Taxe' : 'Tax'))} : ${money(inv.tax)}`];
  };
  const warranty = Number(inv.warranty_days) > 0
    ? (Number(inv.warranty_days) >= 36500
      ? ['Garantie : à vie (pièces et main-d’œuvre)', 'Warranty: lifetime (parts and labor)']
      : [`Garantie : ${inv.warranty_days} jours (pièces et main-d’œuvre)`, `Warranty: ${inv.warranty_days} days (parts and labor)`])
    : null;
  const block = (fr) => [
    fr ? `Merci de votre visite chez ${store} !` : `Thank you for visiting ${store}!`,
    '',
    `${fr ? 'Facture' : 'Invoice'} ${inv.number} — ${dt(inv.created_at)}`,
    ...inv.lines.map((l) => `- ${l.description} : ${l.qty} x ${money(l.unit_price)} = ${money(l.qty * l.unit_price)}`),
    `${fr ? 'Sous-total' : 'Subtotal'} : ${money(inv.subtotal)}`,
    ...(inv.discount ? [`${fr ? 'Rabais' : 'Discount'} : −${money(inv.discount)}`] : []),
    ...taxLines(fr),
    `Total : ${money(inv.total)}`,
    `${fr ? 'Payé' : 'Paid'} : ${money(inv.paid)}`,
    ...(inv.balance > 0 ? [`${fr ? 'Solde' : 'Balance'} : ${money(inv.balance)}`] : []),
    ...(warranty ? [warranty[fr ? 0 : 1]] : []),
    '',
    `${store} — ${address} — ${phone}`,
    ...(taxNumbersLine(S) ? [taxNumbersLine(S)] : []),
    fr ? `Laissez-nous un avis : ${REVIEW_URL}` : `Leave us a review: ${REVIEW_URL}`,
  ].join('\n');
  return { subject: `${store} — Facture ${inv.number}`, body: `${block(true)}\n\n---\n\n${block(false)}` };
}
function invoiceSmsText(inv, S) {
  const store = S.store_name || 'StationCell';
  const balance = inv.balance > 0 ? ` Solde/Balance : ${money(inv.balance)}.` : '';
  return `${store} — Facture/Invoice ${inv.number} : total ${money(inv.total)}.${balance} Merci ! Thank you! Avis/Review : ${REVIEW_URL}`;
}
// Normalize a customer phone for an sms: link: keep a leading +, add the
// North American +1 to a bare 10-digit number, drop other punctuation.
function smsPhone(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) return '+' + digits;
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return digits;
}
function invoiceMailto(inv, S) {
  const { subject, body } = invoiceEmailText(inv, S);
  const to = String(inv.customer_email || '').trim();
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
function invoiceSmsLink(inv, S) {
  // "?&body=" is the form both iOS and Android messaging apps accept.
  return `sms:${smsPhone(inv.customer_phone)}?&body=${encodeURIComponent(invoiceSmsText(inv, S))}`;
}
// Minimal QR encoder: byte mode, error correction level M, versions 1-6.
// A tracking URL is about 60 bytes, so version 4 usually fits. Returns null
// when the text is too long for version 6. Verified against the segno
// reference encoder (see test/receipt.test.js).
const QR_VERSIONS_M = [
  { size: 21, total: 26, ecc: 10, blocks: 1, align: [] },
  { size: 25, total: 44, ecc: 16, blocks: 1, align: [6, 18] },
  { size: 29, total: 70, ecc: 26, blocks: 1, align: [6, 22] },
  { size: 33, total: 100, ecc: 18, blocks: 2, align: [6, 26] },
  { size: 37, total: 134, ecc: 24, blocks: 2, align: [6, 30] },
  { size: 41, total: 172, ecc: 16, blocks: 4, align: [6, 34] },
];
// Format info (15 bits, MSB first) for error correction level M, masks 0-7.
const QR_FORMAT_M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
function qrGalois() {
  const exp = new Uint8Array(512); const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  return { exp, log };
}
const qrMul = (a, b, gf) => (a && b ? gf.exp[(gf.log[a] + gf.log[b]) % 255] : 0);
function qrGeneratorPoly(degree, gf) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) { next[j] ^= qrMul(poly[j], gf.exp[i], gf); next[j + 1] ^= poly[j]; }
    poly = next;
  }
  return poly;
}
function qrECC(data, degree, gf) {
  const gen = qrGeneratorPoly(degree, gf); // lowest-first, gen[degree] is 1
  const res = new Array(degree).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift(); res.push(0);
    // The division needs the generator coefficients highest-first.
    for (let i = 0; i < degree; i++) res[i] ^= qrMul(gen[degree - 1 - i], factor, gf);
  }
  return res;
}
function qrMatrix(text) {
  const gf = qrGalois();
  const bytes = new TextEncoder().encode(text);
  const vi = QR_VERSIONS_M.findIndex((v) => bytes.length <= v.total - v.ecc * v.blocks - 2);
  if (vi === -1) return null;
  const v = QR_VERSIONS_M[vi];
  const size = v.size;
  const dataLen = v.total - v.ecc * v.blocks;
  // Bit stream: mode 0100, 8-bit length, data, terminator, byte pad, 0xEC/0x11 pad.
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(0b0100, 4); push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const capacity = dataLen * 8;
  push(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  const pad = [0xec, 0x11];
  for (let i = 0; bits.length < capacity; i++) push(pad[i % 2], 8);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  // Split into blocks, add ECC, interleave data then ECC codewords.
  const perBlock = dataLen / v.blocks;
  const blocks = [];
  for (let b = 0; b < v.blocks; b++) blocks.push(codewords.slice(b * perBlock, (b + 1) * perBlock));
  const stream = [];
  for (let i = 0; i < perBlock; i++) for (const bl of blocks) stream.push(bl[i]);
  const eccBlocks = blocks.map((bl) => qrECC(bl, v.ecc, gf));
  for (let i = 0; i < v.ecc; i++) for (const eb of eccBlocks) stream.push(eb[i]);
  const allBits = [];
  for (const cw of stream) for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
  // Matrix with the function patterns.
  const matrix = Array.from({ length: size }, () => new Array(size).fill(null));
  const func = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r, c, val) => { matrix[r][c] = val; func[r][c] = true; };
  const finder = (r0, c0) => {
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
      const r1 = r0 + r; const c1 = c0 + c;
      if (r1 < 0 || c1 < 0 || r1 >= size || c1 >= size) continue;
      let val;
      if (r === -1 || r === 7 || c === -1 || c === 7) val = 0; // separator
      else if (r === 0 || r === 6 || c === 0 || c === 6) val = 1; // outer border
      else if (r === 1 || r === 5 || c === 1 || c === 5) val = 0; // white ring
      else val = 1; // center 3x3
      set(r1, c1, val);
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0 ? 1 : 0); set(i, 6, i % 2 === 0 ? 1 : 0); } // timing
  for (const r of v.align) for (const c of v.align) {
    if (matrix[r][c] !== null) continue; // overlaps a finder pattern
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, (Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0)) ? 1 : 0);
  }
  set(4 * (vi + 1) + 9, 8, 1); // dark module
  for (let i = 0; i < 9; i++) { if (i !== 6) { func[8][i] = true; func[i][8] = true; } } // format areas
  for (let i = 0; i < 8; i++) { func[8][size - 1 - i] = true; func[size - 1 - i][8] = true; }
  // Data goes in a zigzag from the bottom right, skipping the timing column.
  let bit = 0; let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < size; k++) {
      const row = up ? size - 1 - k : k;
      for (let c = 0; c < 2; c++) {
        const cc = col - c;
        if (!func[row][cc]) matrix[row][cc] = bit < allBits.length ? allBits[bit++] : 0;
      }
    }
    up = !up;
  }
  const masks = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
  ];
  const writeFormat = (m, mask) => {
    const f = QR_FORMAT_M[mask];
    const p1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    const p2 = [[8, size - 1], [8, size - 2], [8, size - 3], [8, size - 4], [8, size - 5], [8, size - 6], [8, size - 7], [8, size - 8], [size - 7, 8], [size - 6, 8], [size - 5, 8], [size - 4, 8], [size - 3, 8], [size - 2, 8], [size - 1, 8]];
    p1.forEach(([r, c], i) => { m[r][c] = Number(f[i]); });
    p2.forEach(([r, c], i) => { m[r][c] = Number(f[14 - i]); }); // second copy is written LSB first
  };
  const penalty = (m) => {
    let score = 0;
    const runs = (line) => { let run = 1; for (let i = 1; i < line.length; i++) { if (line[i] === line[i - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; } else run = 1; } };
    for (let r = 0; r < size; r++) runs(m[r]);
    for (let c = 0; c < size; c++) runs(m.map((row) => row[c]));
    for (let r = 0; r < size - 1; r++) for (let c = 0; c < size - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
    const finderLike = (line) => { const s = line.join(''); let i = 0; while ((i = s.indexOf('10111010000', i)) !== -1) { score += 40; i++; } i = 0; while ((i = s.indexOf('00001011101', i)) !== -1) { score += 40; i++; } };
    for (let r = 0; r < size; r++) finderLike(m[r]);
    for (let c = 0; c < size; c++) finderLike(m.map((row) => row[c]));
    const dark = m.flat().reduce((a, b) => a + b, 0);
    score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
    return score;
  };
  let best = null; let bestScore = Infinity; let bestMask = 0;
  for (let mask = 0; mask < 8; mask++) {
    const m = matrix.map((row) => row.slice());
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!func[r][c] && masks[mask](r, c)) m[r][c] ^= 1;
    writeFormat(m, mask);
    const s = penalty(m);
    if (s < bestScore) { bestScore = s; best = m; bestMask = mask; }
  }
  return { size, mask: bestMask, modules: best };
}
// Inline SVG for a QR code (quiet zone included), sized by the .r-qr CSS class.
function qrSVG(text) {
  const q = qrMatrix(text);
  if (!q) return '';
  const n = q.size + 8;
  let rects = '';
  for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.modules[r][c]) rects += `<rect x="${c + 4}" y="${r + 4}" width="1" height="1"/>`;
  return `<svg class="r-qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${n}" height="${n}" fill="#fff"/>${rects}</svg>`;
}
function ticketReceiptHTML(t, S, trackUrl) {
  const sep = '<div class="r-sep"></div>';
  const row = (l, r) => `<div class="r-row"><span>${l}</span><span>${r}</span></div>`;
  return `<div>
    <div class="r-center"><img src="${LOGO_SRC}" class="r-logo" alt="StationCell">
  <div class="r-tagline">VENTE • RÉPARATION • ÉCHANGE • ACCESSOIRES</div><br>${esc(S.store_address)}<br>${esc(S.store_phone)}</div>
    ${sep}
    <div class="r-center"><b style="font-size:21px">Reçu de réparation ${esc(t.number)}</b><br>${dt(t.created_at)}</div>
    <div>Client : ${esc(t.customer_name)} ${esc(t.customer_phone)}</div>
    <div>Appareil : ${esc([t.brand, t.model].join(' ').trim() || t.device_type)}${t.serial ? ` · ${esc(t.serial)}` : ''}</div>
    <div>Problème : ${esc(t.issue)}</div>
    ${sep}
    ${row('Estimation', money(t.estimate))}
    ${t.deposit_total ? row('Acompte payé', money(t.deposit_total)) : ''}
    ${row('Échéance', d(t.due_date))}
    ${Object.entries(t.custom || {}).map(([k, v]) => row(esc(k), esc(v))).join('')}
    ${sep}
    ${S.terms ? `<div class="r-terms">${esc(S.terms)}</div>` : ''}
    <div class="r-center">Signature : ______________________</div>
    ${sep}
    <div class="r-center">Suivez votre réparation !</div>
    ${qrSVG(trackUrl)}
    <div class="r-center">Scannez pour suivre votre réparation</div>
    </div>`;
}
function docHead(title, number, date) {
  return `<div class="head"><div><div style="font-size:18px;font-weight:700">${esc(S.store_name)}</div><div>${esc(S.store_address)}</div><div>${esc(S.store_phone)} ${esc(S.store_email)}</div>${taxNumbersLine(S) ? `<div>${esc(taxNumbersLine(S))}</div>` : ''}</div>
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
// Loyalty members: only customers who created a card, richest balance first.
// Header totals cover every card (they stay put while searching); clicking a
// row opens the existing customer file.
async function pageLoyalty(el) {
  el.innerHTML = pageTop('Fidélité') + `
  <div class="grid g3" id="loy-totals"></div>
  <div class="card"><input id="q" placeholder="Rechercher un nom, un téléphone, un courriel…" autofocus><div id="res" style="margin-top:10px"></div>
  <div class="small muted" style="margin-top:8px">Nouvelle inscription : 10 % de rabais sur le premier achat, jusqu'à 20 $ · 1 $ dépensé avant taxes = 1 point · 100 points = 10 $ de rabais. Seuls les clients qui ont créé leur carte apparaissent ici.</div></div>`;
  const load = async () => {
    const { members, totals } = await GET('/loyalty-members?q=' + encodeURIComponent($('#q').value));
    $('#loy-totals').innerHTML = `
    <div class="card stat"><div class="n">${totals.cards}</div><div class="l">Cartes de fidélité</div></div>
    <div class="card stat"><div class="n">${totals.points}</div><div class="l">Points en circulation</div></div>
    <div class="card stat"><div class="n">${money(totals.redeemable)}</div><div class="l">Rabais total disponible</div></div>
    <div class="card stat"><div class="n">${totals.welcome_available || 0}</div><div class="l">Rabais de bienvenue 10 % encore disponibles</div></div>`;
    $('#res').innerHTML = members.length ? `<div class="table-wrap"><table><tr><th>Client</th><th>Téléphone</th><th>Courriel</th><th class="right">Points</th><th class="right">Rabais disponible</th><th>Bienvenue 10 %</th></tr>${members.map((c) => `<tr class="click" data-href="#/customers/${c.id}"><td>${esc(c.first_name)} ${esc(c.last_name)}</td><td>${esc(c.phone)}</td><td>${esc(c.email)}</td><td class="right"><b>${c.points}</b></td><td class="right">${c.redeemable > 0 ? `<b>${money(c.redeemable)}</b>` : money(0)}</td><td>${c.welcome_discount_available ? '<b>Disponible</b>' : '—'}</td></tr>`).join('')}</table></div>` : '<div class="empty">Aucune carte de fidélité pour cette recherche.</div>';
    bindRows(el);
  };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 200); };
  load();
}
async function pageCustomer(el, id) {
  const c = await GET('/customers/' + id);
  const loyalty = await GET(`/customers/${id}/loyalty`);
  const loyaltyUrl = `${S.public_url ? S.public_url.replace(/\/$/, '') : location.origin}/loyalty/${loyalty.code}`;
  el.innerHTML = pageTop(`${esc(c.first_name)} ${esc(c.last_name)}`, `<button class="btn" id="edit">Edit</button>${isRole('manager') ? '<button class="btn" id="credit">Store credit</button>' : ''}<a class="btn primary" href="#/tickets/new?customer=${c.id}">+ New ticket</a>`) + `
  <div class="split"><div class="grid">
    <div class="card"><h2>Tickets</h2>${c.tickets.length ? `<table>${c.tickets.map((t) => `<tr class="click" data-href="#/tickets/${t.id}"><td class="mono">${esc(t.number)}</td><td>${esc(t.brand)} ${esc(t.model)}<div class="small muted">${esc(t.issue)}</div></td><td>${statusPill(t.status)}</td><td>${d(t.created_at)}</td></tr>`).join('')}</table>` : '<div class="muted">None</div>'}</div>
    <div class="card"><h2>Invoices</h2>${c.invoices.length ? `<table>${c.invoices.map((i) => `<tr class="click" data-href="#/invoices/${i.id}"><td class="mono">${esc(i.number)}</td><td>${statusPill(i.status)}</td><td class="right">${money(i.total)}</td><td>${d(i.created_at)}</td></tr>`).join('')}</table>` : '<div class="muted">None</div>'}</div>
  </div><div class="card"><h2>Contact</h2><div>${esc(c.phone)}</div><div>${esc(c.email)}</div><div>${esc(c.company)}</div><div>${esc(c.address)}</div>
    <div class="hr"></div><h3>Store credit</h3><div class="stat"><div class="n">${money(c.store_credit)}</div></div>
    <div class="hr"></div><h3>Carte de fidélité</h3><div>${loyaltyLine(c)}</div>
    <div class="small muted" style="margin-top:4px">Nouvelle inscription : 10 % de rabais sur le premier achat, jusqu'à 20 $ · 1 $ dépensé avant taxes = 1 point (réparations comprises) · 100 points = 10 $ de rabais.</div>
    <div style="width:120px;margin-top:8px">${qrSVG(loyaltyUrl)}</div>
    <div style="background:#fff;padding:8px;border:1px solid var(--line);border-radius:8px;margin-top:8px">${window.code128SVG ? window.code128SVG(loyalty.code) : ''}<div style="text-align:center;font-family:monospace;letter-spacing:2px" class="small">${esc(loyalty.code)}</div></div>
    <div class="small muted" style="margin-top:4px">Code-barres à scanner à la caisse (le client l'a aussi sur sa page de fidélité).</div>
    <div class="code">${esc(loyaltyUrl)}</div><div class="row" style="margin-top:6px"><button class="btn sm" id="copyloy">Copy</button><a class="btn sm" target="_blank" href="${esc(loyaltyUrl)}">Open</a></div>
    ${c.notes ? `<div class="hr"></div><h3>Notes</h3><div>${esc(c.notes)}</div>` : ''}<div class="small muted" style="margin-top:10px">Customer since ${d(c.created_at)}</div></div></div>`;
  bindRows(el);
  $('#copyloy').onclick = () => navigator.clipboard.writeText(loyaltyUrl).then(() => toast('Copied'));
  $('#edit').onclick = () => editCustomer(c, () => pageCustomer(el, id));
  if ($('#credit')) $('#credit').onclick = () => {
    const m = modal(`<h2>Adjust store credit</h2><form id="sf">${field('Amount (negative to deduct)', inp('amount', '', 'type="number" step="0.01" required autofocus'))}${field('Reason', inp('reason'))}<button class="btn primary">Save</button></form>`);
    $('#sf', m).onsubmit = act(async (e) => { await POST(`/customers/${c.id}/store-credit`, form(e.target)); closeModal(); pageCustomer(el, id); });
  };
}

// ------------------------------------------------------------------ inventory
async function pageInventory(el) {
  el.innerHTML = pageTop('Inventory', `${isRole('manager') ? '<button class="btn" id="imp">Import CSV</button><button class="btn" id="count">Stock count</button><button class="btn primary" id="new">+ New item</button>' : ''}`) + `
    <div class="card"><div class="row"><input class="grow" id="q" placeholder="Search name, SKU, barcode (scanners work here)…" autofocus>${sel('kind', [['', 'All types'], ['part', 'Parts'], ['product', 'Products'], ['service', 'Services']], '')}<label class="check"><input type="checkbox" id="low"> Low stock only</label></div><div class="row" id="cats" style="margin-top:10px"></div><div id="res" style="margin-top:10px"></div></div>`;
  // Category buttons (All + one per category present) filter the list to a
  // single category, like the POS section buttons; matching ignores case and
  // accents. cat is null for All, '' for uncategorized, else the normalized
  // category name. Buttons come from the full catalog so they stay put while
  // searching; search, type and low-stock filters combine with the button.
  const normCat = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const sections = S.pos_sections || [];
  const sectionOrder = new Map(sections.map((name, idx) => [normCat(name), idx]));
  const catRank = (k) => (k === '' ? 2 : sectionOrder.has(k) ? 0 : 1);
  const catSort = ([a], [b]) => catRank(a) - catRank(b) || (sectionOrder.get(a) ?? 0) - (sectionOrder.get(b) ?? 0) || a.localeCompare(b);
  let cat = null;
  const drawCats = async () => {
    const catalog = await GET('/items?limit=5000');
    const cats = new Map();
    for (const i of catalog) {
      const key = normCat(i.category);
      const c = cats.get(key) || { label: sections[sectionOrder.get(key)] || String(i.category || '').trim() || 'Uncategorized', n: 0 };
      c.n++; cats.set(key, c);
    }
    const btn = (key, label, n) => `<button class="btn sm${cat === key ? ' primary' : ''}" data-cat="${esc(key ?? '')}"${key === null ? ' data-all="1"' : ''} aria-pressed="${cat === key}">${esc(label)} <span class="small${cat === key ? '' : ' muted'}">(${n})</span></button>`;
    $('#cats', el).innerHTML = btn(null, 'All', catalog.length) + [...cats.entries()].sort(catSort).map(([key, c]) => btn(key, c.label, c.n)).join('');
    $$('#cats [data-cat]', el).forEach((b) => (b.onclick = () => { cat = b.dataset.all ? null : b.dataset.cat; drawCats(); load(); }));
  };
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#q').value, kind: $('[name=kind]', el).value, low: $('#low').checked ? '1' : '', limit: '5000' });
    const rows = (await GET('/items?' + qs)).filter((i) => cat === null || normCat(i.category) === cat);
    // Group by category so the list reads section by section, not all mixed
    // together. POS sections come first in their configured order, other
    // categories alphabetically, uncategorized last.
    const groups = new Map();
    for (const i of rows) {
      const key = normCat(i.category);
      const g = groups.get(key) || { label: sections[sectionOrder.get(key)] || String(i.category || '').trim() || 'Uncategorized', items: [], units: 0, value: 0 };
      g.items.push(i);
      if (i.kind !== 'service') { g.units += Math.max(i.stock, 0); g.value += Math.max(i.stock, 0) * i.cost; }
      groups.set(key, g);
    }
    const ordered = [...groups.entries()].sort(catSort).map(([, g]) => g);
    const itemRow = (i) => `<tr class="click" data-href="#/inventory/${i.id}"><td>${esc(i.name)}<div class="small muted mono">${esc(i.sku)}</div></td><td>${esc(i.supplier)}</td><td class="right">${money(i.cost)}</td><td class="right">${money(i.price)}</td>
      <td class="right">${i.kind === 'service' ? '—' : `<span class="pill ${i.stock <= i.min_stock ? 'bad' : 'ok'}">${i.stock}</span>`}</td></tr>`;
    $('#res').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>Item</th><th>Supplier</th><th class="right">Cost</th><th class="right">Price</th><th class="right">Stock</th></tr>
      ${ordered.map((g) => `<tr class="group-head"><td colspan="5"><b>${esc(g.label)}</b> <span class="small muted">· ${g.items.length} item${g.items.length > 1 ? 's' : ''} · ${g.units} unit${g.units > 1 ? 's' : ''} · ${money(g.value)} (cost)</span></td></tr>${g.items.map(itemRow).join('')}`).join('')}</table></div>` : `<div class="empty">${cat === null ? 'No items.' : 'No items in this category.'}</div>`;
    bindRows(el);
  };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 150); };
  $('[name=kind]', el).onchange = load; $('#low').onchange = load;
  if ($('#new')) {
    $('#new').onclick = () => editItem(null, (i) => (location.hash = '#/inventory/' + i.id));
    $('#imp').onclick = importItems(async () => { await drawCats(); load(); });
    $('#count').onclick = stockCount;
  }
  drawCats(); load();
}
function editItem(i, done) {
  const m = modal(`<h2>${i ? 'Edit' : 'New'} item</h2><form id="itf"><div class="grid g2">
    ${field('Name', inp('name', i?.name, 'required autofocus'))}${field('Type', sel('kind', [['part', 'Part'], ['product', 'Retail product'], ['service', 'Service / labor']], i?.kind || 'part'))}
    ${field('SKU (blank = auto)', inp('sku', i?.sku))}${field('Barcode', inp('barcode', i?.barcode))}
    ${field('Category', inp('category', i?.category, 'list="cats"'))}${field('Supplier', inp('supplier', i?.supplier ?? (S.p4c_enabled ? 'Parts4Cells' : ''), 'list="sup"'))}
    ${field('Supplier SKU', inp('supplier_sku', i?.supplier_sku))}${field('Lien du produit (fournisseur)', inp('supplier_url', i?.supplier_url, 'type="url" placeholder="https://www.mobilesentrix.ca/…"'))}${field('Low-stock level', inp('min_stock', i?.min_stock ?? 2, 'type="number" step="1"'))}
    ${field('Cost', inp('cost', i?.cost ?? '', 'type="number" step="0.01"'))}${field('Price', inp('price', i?.price ?? '', 'type="number" step="0.01"'))}
    ${i ? '' : field('Opening stock', inp('stock', 0, 'type="number"'))}<div class="field"><label>&nbsp;</label><label class="check"><input type="checkbox" name="taxable" ${i?.taxable === 0 ? '' : 'checked'}> Taxable</label></div>
    </div><datalist id="sup"><option value="MobileSentrix"><option value="MTech">${S.p4c_enabled ? '<option value="Parts4Cells">' : ''}</datalist><datalist id="cats">${(S.pos_sections || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist><button class="btn primary">Save</button></form>`);
  $('#itf', m).onsubmit = act(async (e) => { const f = form(e.target); const r = i ? await PUT('/items/' + i.id, f) : await POST('/items', f); closeModal(); done(r); });
}
const importItems = (reload) => () => {
  const m = modal(`<h2>Import items from CSV</h2><p class="small muted">Columns (header row required): name, sku, category, kind, cost, price, stock, min_stock, supplier, supplier_sku, supplier_url, barcode</p><input type="file" id="file" accept=".csv,text/csv"><div id="prev" class="small muted" style="margin:8px 0"></div><button class="btn primary" id="go" disabled>Import</button>`);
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
  <div class="card"><h2>Details</h2><table><tr><td class="muted">SKU</td><td class="mono">${esc(i.sku)}</td></tr><tr><td class="muted">Barcode</td><td class="mono">${esc(i.barcode)}</td></tr><tr><td class="muted">Category</td><td>${esc(i.category)}</td></tr><tr><td class="muted">Supplier</td><td>${esc(i.supplier)} <span class="mono">${esc(i.supplier_sku)}</span></td></tr>${i.supplier_url ? `<tr><td class="muted">Lien du produit</td><td><a target="_blank" rel="noopener" href="${esc(i.supplier_url)}">Ouvrir chez le fournisseur ↗</a></td></tr>` : ''}<tr><td class="muted">Taxable</td><td>${i.taxable ? 'Yes' : 'No'}</td></tr></table>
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
  const cart = []; let customer = null; let discount = 0; let section = null; let taxInclusive = false; let useLoyalty = false; let useWelcome = false;
  // Load the whole catalog (up to 5000): the server defaults to 200 rows, and with a
  // large repair catalog the search box would otherwise never find items past the
  // first 200 alphabetically. Tiles still show only the first 60 matches.
  const items = await GET('/items?limit=5000');
  // The shop's eight sections always get a big button, even if the saved
  // Settings list is missing some (Réparation, Téléphones and Pièce were
  // absent on screen on 2026-12-22). Extra saved sections keep their place.
  const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const sections = [...(S.pos_sections || [])];
  for (const s of ['Étuis', 'Tempered glass', 'Câble', 'Cube de charge', 'Réparation', 'Écouteurs', 'Téléphones', 'Pièce']) {
    if (!sections.some((x) => normName(x) === normName(s))) sections.push(s);
  }
  // Section buttons match item categories ignoring case, accents and extra spaces.
  const normSec = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  el.innerHTML = pageTop('Point of sale') + `<div class="pos"><div class="card">
      <input id="q" placeholder="Scan barcode or search products…" autofocus><div class="pos-secs" id="secs"></div><div class="tiles" id="tiles" style="margin-top:10px"></div></div>
    <div class="card"><h2>Sale</h2><input id="loyscan" placeholder="Scanner la carte de fidélité du client…" autocomplete="off" style="margin-bottom:8px"><div id="cust"></div><div class="hr"></div><div class="row" style="margin:8px 0;flex-wrap:wrap"><input id="mdesc" placeholder="Article manuel — description…" style="flex:1;min-width:140px"><input id="mprice" type="number" min="0" step="0.01" placeholder="Prix" style="width:110px"><button class="btn" id="madd">+ Ajouter</button></div><div id="cart"></div></div></div>`;
  const drawSecs = () => {
    $('#secs').innerHTML = [''].concat(sections).map((s) => `<button class="btn sec-btn${section === s ? ' primary' : ''}" data-sec="${esc(s)}">${s === '' ? 'All' : esc(s)}</button>`).join('');
    // Clicking the active section again closes it and hides the products.
    $$('#secs [data-sec]', el).forEach((b) => (b.onclick = () => { section = section === b.dataset.sec ? null : b.dataset.sec; drawSecs(); tiles(); }));
  };
  const tiles = () => {
    const q = $('#q').value.toLowerCase();
    // No product grid until a section is tapped; searching or scanning
    // (typing in the box) always shows matches, across every section
    // when none is selected.
    if (!q && section === null) { $('#tiles').innerHTML = '<div class="muted">Choisis une catégorie pour voir les produits, ou scanne / cherche un article.</div>'; return; }
    const list = items.filter((i) => (!section || normSec(i.category) === normSec(section)) && (!q || `${i.name} ${i.sku} ${i.barcode} ${i.category}`.toLowerCase().includes(q))).slice(0, 60);
    $('#tiles').innerHTML = list.map((i) => `<button class="tile" data-id="${i.id}"><b>${esc(i.name)}</b><span class="muted small">${money(i.price)}${i.kind !== 'service' ? ` · ${i.stock} left` : ''}</span></button>`).join('') || (section ? '<div class="muted">No items in this section</div>' : '<div class="muted">No match</div>');
    $$('.tile', el).forEach((b) => (b.onclick = () => add(items.find((i) => i.id == b.dataset.id))));
  };
  const add = (i) => { const l = cart.find((x) => x.item_id === i.id && x.description === i.name); l ? l.qty++ : cart.push({ item_id: i.id, description: i.name, qty: 1, unit_price: i.price, taxable: i.taxable }); draw(); };
  const totals = () => {
    const sub = cart.reduce((a, l) => a + l.qty * l.unit_price, 0);
    const taxBase = cart.reduce((a, l) => a + (l.taxable ? l.qty * l.unit_price : 0), 0);
    const manualDisc = Math.min(discount, sub);
    // Loyalty tranches come off before taxes, like an ordinary discount.
    // The 10% welcome discount does too, and the two never stack: picking
    // one in showCust turns the other off.
    const loyaltyAmt = useLoyalty && customer ? Math.min(Math.floor((Number(customer.loyalty_points) || 0) / 100), Math.floor(Math.max(0, sub - manualDisc) / 10)) * 10 : 0;
    let welcomeAmt = 0; let welcomeGross = 0;
    if (useWelcome && customer) {
      if (!taxInclusive) {
        welcomeAmt = Math.min(20, Math.round(Math.max(0, sub - manualDisc) * 10) / 100);
        welcomeGross = welcomeAmt;
      } else {
        // Prices include taxes: 10% of the pre-tax base, grossed back up
        // by the taxes that no longer apply to it (mirrors the server).
        const rate = (S.tax_rate + (S.tax_rate_2 || 0)) / 100;
        const taxableAfter = Math.max(0, taxBase - (sub ? manualDisc * taxBase / sub : 0));
        const preTaxTaxable = rate > 0 ? taxableAfter / (1 + rate) : taxableAfter;
        const preTaxBase = Math.max(0, sub - manualDisc - taxableAfter + preTaxTaxable);
        welcomeAmt = Math.min(20, Math.round(preTaxBase * 10) / 100);
        const share = preTaxBase > 0 ? preTaxTaxable / preTaxBase : 0;
        welcomeGross = Math.round((welcomeAmt + welcomeAmt * share * rate) * 100) / 100;
      }
    }
    const disc = manualDisc; const taxable = Math.max(0, taxBase - (sub ? (disc + loyaltyAmt + welcomeGross) * taxBase / sub : 0));
    if (taxInclusive) {
      // Prices already include the taxes: pull them out of the taxable part.
      // The second tax absorbs the rounding so base + tax1 + tax2 = price.
      const base = Math.round(taxable / (1 + S.tax_rate / 100 + (S.tax_rate_2 || 0) / 100) * 100) / 100;
      const tax1 = Math.round(base * (S.tax_rate / 100) * 100) / 100;
      const tax2 = (S.tax_rate_2 || 0) > 0 ? Math.round((taxable - base - tax1) * 100) / 100 : 0;
      const tax = Math.round((tax1 + tax2) * 100) / 100;
      return { sub, disc, loyaltyAmt, welcomeAmt, tax, tax1, tax2, total: Math.round((sub - disc - loyaltyAmt - welcomeGross) * 100) / 100 };
    }
    const tax1 = Math.round(taxable * (S.tax_rate / 100) * 100) / 100;
    const tax2 = Math.round(taxable * ((S.tax_rate_2 || 0) / 100) * 100) / 100;
    const tax = Math.round((tax1 + tax2) * 100) / 100;
    return { sub, disc, loyaltyAmt, welcomeAmt, tax, tax1, tax2, total: Math.round((sub - disc - loyaltyAmt - welcomeAmt + tax) * 100) / 100 };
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
    box.innerHTML = `<tr><td>Subtotal</td><td class="right">${money(t.sub)}</td></tr><tr><td>Discount</td><td class="right">−${money(t.disc)}</td></tr>${t.loyaltyAmt ? `<tr><td>Rabais fidélité</td><td class="right">−${money(t.loyaltyAmt)}</td></tr>` : ''}${t.welcomeAmt ? `<tr><td>Rabais de bienvenue 10 %</td><td class="right">−${money(t.welcomeAmt)}</td></tr>` : ''}${taxRows(t)}<tr class="grand"><td>Total</td><td class="right">${money(t.total)}</td></tr>`;
  };
  // Inputs update the cart and totals on every keystroke without rebuilding the buttons,
  // so a click on Cash/Card right after typing is never lost.
  const draw = () => {
    $('#cart').innerHTML = cart.length ? `<table>${cart.map((l, i) => `<tr><td><input type="text" value="${esc(l.description)}" data-d="${i}" aria-label="Description" placeholder="Modèle du téléphone…"></td><td style="width:70px"><input type="number" min="1" step="1" value="${esc(l.qty)}" data-q="${i}" aria-label="Quantity"></td><td style="width:96px"><input type="number" min="0" step="0.01" value="${esc(l.unit_price)}" data-p="${i}" aria-label="Price"></td><td><button class="btn sm danger" data-x="${i}" aria-label="Remove">✕</button></td></tr>`).join('')}</table>
      <div class="row" style="margin-top:8px"><label for="disc" style="margin:0">Discount</label><input type="number" min="0" step="0.01" id="disc" value="${discount || ''}" style="width:110px"></div>
      <div class="row" style="margin-top:8px"><label class="check" style="margin:0"><input type="checkbox" id="taxincl" ${taxInclusive ? 'checked' : ''}> Taxes incluses</label></div>
      <table class="totals" id="tot" style="margin-top:8px"></table>
      <div class="row" style="margin-top:10px">${['cash', 'card', 'transfer'].map((mth) => `<button class="btn primary" data-pay="${mth}">${mth[0].toUpperCase() + mth.slice(1)}</button>`).join('')}<button class="btn" data-pay="">Save unpaid</button><button class="btn danger" id="clear">Clear</button></div>`
      : '<div class="muted">Cart is empty. Tap a product, scan a barcode, or add a manual item.</div>';
    drawTotals();
    $$('[data-q]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.q].qty = Math.max(0, Number(x.value) || 0); drawTotals(); }));
    $$('[data-p]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.p].unit_price = Math.max(0, Number(x.value) || 0); drawTotals(); }));
    $$('[data-d]', el).forEach((x) => (x.oninput = () => { cart[x.dataset.d].description = x.value; }));
    $$('[data-x]', el).forEach((x) => (x.onclick = () => { cart.splice(Number(x.dataset.x), 1); draw(); }));
    if ($('#disc')) $('#disc').oninput = (e) => { discount = Math.max(0, Number(e.target.value) || 0); drawTotals(); };
    if ($('#taxincl')) $('#taxincl').onchange = (e) => { taxInclusive = e.target.checked; drawTotals(); };
    if ($('#clear')) $('#clear').onclick = () => { cart.length = 0; discount = 0; taxInclusive = false; useLoyalty = false; useWelcome = false; showCust(customer); draw(); };
    $$('[data-pay]', el).forEach((b) => (b.onclick = act(async () => {
      const lines = cart.filter((l) => l.qty > 0);
      if (!lines.length) throw new Error('Cart is empty');
      const method = b.dataset.pay; let reference = '';
      const total = totals().total;
      if (method === 'cash') { const given = prompt(`Total ${money(total)} — cash received?`, total.toFixed(2)); if (given === null) return; if (Number(given) < total) throw new Error('Cash received is less than the total — use "Save unpaid" and take a partial payment on the invoice.'); const ch = Number(given) - total; if (ch > 0.004) alert(`Change due: ${money(ch)}`); }
      if (method === 'card') { const ref = prompt('Card reference / last 4 (optional)'); if (ref === null) return; reference = ref; }
      const inv = await POST('/invoices', { customer_id: customer?.id || null, lines, discount, tax_inclusive: taxInclusive, use_loyalty_credit: useLoyalty, use_welcome_discount: useWelcome, payments: method ? [{ method, reference }] : [] });
      toast('Sale ' + inv.number + ' saved' + (inv.loyalty_points_earned > 0 ? ` — ${inv.loyalty_points_earned} points de fidélité gagnés !` : '')); location.hash = '#/invoices/' + inv.id;
    })));
  };
  const showCust = (c) => { customer = c; if (!c) { useLoyalty = false; useWelcome = false; }
    const redeemable = Math.floor((Number(c?.loyalty_points) || 0) / 100) * 10;
    const welcome = !!(c?.loyalty_welcome_available ?? c?.loyalty?.welcome_discount_available);
    const hasCard = !!(c?.loyalty_code ?? c?.loyalty?.code);
    $('#cust').innerHTML = c ? `<div class="row" style="justify-content:space-between"><span><b>${esc(c.first_name)} ${esc(c.last_name)}</b> <span class="muted">${esc(c.phone)}</span></span><button class="btn sm" id="rmc">✕</button></div>
      <div class="small" style="margin-top:4px">${hasCard ? loyaltyLine(c) : 'Pas encore de carte de fidélité.'}${welcome ? ` <button class="btn sm${useWelcome ? ' primary' : ''}" id="welbtn">${useWelcome ? 'Rabais de bienvenue 10 % appliqué ✓' : 'Appliquer 10 % bienvenue (max 20 $)'}</button>` : ''}${redeemable > 0 ? ` <button class="btn sm${useLoyalty ? ' primary' : ''}" id="loybtn">${useLoyalty ? 'Rabais fidélité appliqué ✓' : `Appliquer le rabais fidélité (−${money(redeemable)} max)`}</button>` : ''}${!hasCard ? ' <button class="btn sm" id="mkcard">Créer la carte fidélité (+10 % bienvenue, max 20 $)</button>' : ''}${welcome && redeemable > 0 ? '<div class="muted">Le rabais de bienvenue et le rabais en points ne sont pas cumulables : choisis le plus avantageux.</div>' : ''}</div>`
      : '<button class="btn sm" id="addc">+ Attach customer</button>';
    if ($('#rmc')) $('#rmc').onclick = () => { showCust(null); draw(); };
    if ($('#loybtn')) $('#loybtn').onclick = () => { useLoyalty = !useLoyalty; if (useLoyalty) useWelcome = false; showCust(customer); draw(); };
    if ($('#welbtn')) $('#welbtn').onclick = () => { useWelcome = !useWelcome; if (useWelcome) useLoyalty = false; showCust(customer); draw(); };
    if ($('#mkcard')) $('#mkcard').onclick = act(async () => {
      const loy = await GET(`/customers/${customer.id}/loyalty`);
      customer.loyalty_code = loy.code; customer.loyalty_points = loy.points;
      customer.loyalty_welcome_available = loy.welcome_discount_available ? 1 : 0; customer.loyalty = loy;
      toast('Carte de fidélité créée — rabais de bienvenue de 10 % (max 20 $) disponible');
      showCust(customer); draw();
    });
    if ($('#addc')) $('#addc').onclick = () => { const m = modal('<h2>Customer</h2><div id="pk"></div>'); customerPicker($('#pk', m), (c2) => { closeModal(); showCust(c2); }); };
  };
  // Loyalty card scan: a barcode scanner types the code + Enter, like a
  // keyboard. Works in the dedicated field and in the product search box
  // (where the scanner usually lands), attaching the customer to the sale.
  const scanLoyalty = async (raw) => {
    const code = String(raw || '').trim().toLowerCase();
    if (!/^[0-9a-f]{18}$/.test(code)) return false;
    try {
      const c = await GET('/customers/by-loyalty/' + code);
      useLoyalty = false; useWelcome = false; showCust(c); draw();
      toast(`Client fidélité : ${c.first_name} ${c.last_name} — ${loyaltyLine(c).replace(/<[^>]+>/g, '')}`);
    } catch { toast('Carte de fidélité introuvable', true); }
    return true;
  };
  $('#loyscan').onkeydown = async (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value; e.target.value = '';
    if (!(await scanLoyalty(v))) toast('Code de fidélité invalide', true);
  };
  $('#q').oninput = tiles;
  $('#q').onkeydown = async (e) => { if (e.key === 'Enter') { const code = e.target.value.trim(); const hit = items.find((i) => i.barcode === code || i.sku === code); if (hit) { add(hit); e.target.value = ''; tiles(); } else if (await scanLoyalty(code)) { e.target.value = ''; tiles(); } } };
  // Manual item: sell a product that is not in the inventory yet (temporary,
  // while the catalog is being entered). The line has no item, so it never
  // touches stock; the server taxes it like any other retail line.
  const addManual = () => {
    const description = $('#mdesc').value.trim();
    const price = Math.max(0, Number($('#mprice').value) || 0);
    if (!description) { $('#mdesc').focus(); return; }
    cart.push({ description, qty: 1, unit_price: price, taxable: 1 });
    $('#mdesc').value = ''; $('#mprice').value = '';
    draw(); $('#mdesc').focus();
  };
  $('#madd').onclick = addManual;
  $('#mdesc').onkeydown = (e) => { if (e.key === 'Enter') addManual(); };
  $('#mprice').onkeydown = (e) => { if (e.key === 'Enter') addManual(); };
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
    <p><b>Bill to:</b> ${esc(i.customer_name || 'Walk-in customer')}<br>${esc(i.customer_phone || '')} ${esc(i.customer_email || '')}${i.loyalty ? `<br>${loyaltyLine({ loyalty: i.loyalty })}` : ''}${i.loyalty_credit_used > 0 ? `<br>Rabais fidélité appliqué : −${money(i.loyalty_credit_used)} (${i.loyalty_points_used} points)` : ''}${i.loyalty_welcome_used ? `<br>Rabais de bienvenue 10 % appliqué : −${money(i.loyalty_welcome_discount)}` : ''}${i.ticket_number ? `<br><b>Repair ticket:</b> ${esc(i.ticket_number)} · Warranty ${esc(warrantyLabel(i.warranty_days))}` : ''}</p>
    <table><tr><th>Description</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th style="text-align:right">Amount</th></tr>${i.lines.map((l) => `<tr><td>${esc(l.description)}</td><td style="text-align:right">${l.qty}</td><td style="text-align:right">${money(l.unit_price)}</td><td style="text-align:right">${money(l.qty * l.unit_price)}</td></tr>`).join('')}</table>
    <table class="totals" style="width:280px;margin-left:auto;margin-top:8px"><tr><td>Subtotal</td><td class="right">${money(i.subtotal)}</td></tr>${i.discount ? `<tr><td>Discount</td><td class="right">−${money(i.discount)}</td></tr>` : ''}${i.loyalty_credit_used ? `<tr><td>Rabais fidélité (${i.loyalty_points_used} points)</td><td class="right">−${money(i.loyalty_credit_used)}</td></tr>` : ''}${i.loyalty_welcome_used ? `<tr><td>Rabais de bienvenue 10 %</td><td class="right">−${money(i.loyalty_welcome_discount)}</td></tr>` : ''}${taxBlock}<tr class="grand"><td>Total</td><td class="right">${money(i.total)}</td></tr><tr><td>Paid</td><td class="right">${money(i.paid)}</td></tr><tr><td><b>Balance</b></td><td class="right"><b>${money(i.balance)}</b></td></tr>${i.overpaid ? `<tr><td colspan="2" class="small">Deposit exceeded the total by ${money(i.overpaid)} — added to the customer's store credit.</td></tr>` : ''}</table>
    ${i.payments.length ? `<p class="small">Payments: ${i.payments.map((p) => `${esc(p.method)} ${money(p.amount)} (${dt(p.created_at)})`).join('; ')}</p>` : ''}<p class="small">${esc(S.terms)}</p></div>`;
  const receiptDoc = () => invoiceReceiptHTML(i, S);
  const loyaltyBtn = i.customer_id && i.status !== 'void' && i.paid === 0 && !(i.loyalty_credit_used > 0) && !i.loyalty_welcome_used && (i.loyalty?.redeemable || 0) > 0
    ? `<button class="btn" id="loyapply">Appliquer le rabais fidélité (−${money(Math.min(i.loyalty.redeemable, Math.floor(Math.max(0, i.subtotal - i.discount) / 10) * 10))})</button>` : '';
  const welcomeBtn = i.customer_id && i.status !== 'void' && i.paid === 0 && !(i.loyalty_credit_used > 0) && !i.loyalty_welcome_used && i.loyalty?.welcome_discount_available
    ? '<button class="btn" id="welapply">Appliquer 10 % bienvenue (max 20 $)</button>' : '';
  el.innerHTML = pageTop(`Invoice <span class="mono">${esc(i.number)}</span> ${statusPill(i.status)}`, `${welcomeBtn}${loyaltyBtn}<button class="btn" id="printdoc">Print</button><button class="btn" id="printreceipt">Print 80mm receipt</button><a class="btn" href="${esc(invoiceMailto(i, S))}">Envoyer par courriel</a><a class="btn" href="${esc(invoiceSmsLink(i, S))}">Envoyer par SMS</a>${i.status !== 'void' ? '<button class="btn" id="additem">Add item</button>' : ''}${i.balance > 0 && i.status !== 'void' ? '<button class="btn primary" id="pay">Take payment</button>' : ''}${isRole('manager') && i.status !== 'void' ? '<button class="btn danger" id="void">Void</button>' : ''}`) + `<div class="card">${doc()}</div>`;
  if ($('#loyapply')) $('#loyapply').onclick = act(async () => { await POST(`/invoices/${i.id}/loyalty-credit`); toast('Rabais fidélité appliqué'); pageInvoice(el, id); });
  if ($('#welapply')) $('#welapply').onclick = act(async () => { await POST(`/invoices/${i.id}/loyalty-welcome`); toast('Rabais de bienvenue de 10 % appliqué'); pageInvoice(el, id); });
  $('#printdoc').onclick = () => printHTML(doc());
  $('#printreceipt').onclick = () => printHTML(receiptDoc(), 'receipt');
  if ($('#void')) $('#void').onclick = act(async () => { if (!confirm('Void this invoice? Stock from retail lines is returned.')) return; await POST(`/invoices/${i.id}/void`); pageInvoice(el, id); });
  if ($('#pay')) $('#pay').onclick = () => {
    const m = modal(`<h2>Take payment</h2><form id="pf">${field('Amount', inp('amount', i.balance, 'type="number" step="0.01" required autofocus'))}${field('Method', sel('method', [['cash', 'Cash'], ['card', 'Card'], ['transfer', 'Bank transfer'], ['store_credit', 'Store credit'], ['other', 'Other']], 'cash'))}${field('Reference', inp('reference'))}<button class="btn primary">Record payment</button></form>`);
    $('#pf', m).onsubmit = act(async (e) => { await POST(`/invoices/${i.id}/payments`, form(e.target)); closeModal(); toast('Payment recorded'); pageInvoice(el, id); });
  };
  // Add a retail item to this invoice before (or after) payment: a tempered
  // glass, a case or a cable the customer takes with the repair. Stock is
  // deducted like a POS sale and the totals and balance are recomputed.
  if ($('#additem')) $('#additem').onclick = async () => {
    const all = (await GET('/items?limit=5000')).filter((x) => x.kind !== 'service');
    const lines = [];
    const m = modal(`<h2>Add item to invoice</h2>
      <div class="row"><input class="grow" id="iq" placeholder="Search tempered glass, case, cable…"></div><div id="ir"></div>
      <div class="hr"></div><div id="ls"></div>
      <div class="row" style="margin-top:8px"><input class="grow" id="cd" placeholder="Custom item (optional)"><input id="cp" type="number" step="0.01" min="0" placeholder="Price" style="width:110px"><button class="btn" id="cadd">Add</button></div>
      <div class="row" style="margin-top:8px"><button class="btn primary" id="save">Add to invoice</button></div>`, { wide: true });
    const draw = () => {
      $('#ls', m).innerHTML = lines.length ? `<table>${lines.map((l, idx) => `<tr><td>${esc(l.description)}</td><td style="width:80px"><input type="number" min="1" value="${l.qty}" data-q="${idx}"></td><td style="width:110px"><input type="number" step="0.01" min="0" value="${l.unit_price}" data-c="${idx}"></td><td><button class="btn sm danger" data-r="${idx}">✕</button></td></tr>`).join('')}</table>` : '<div class="muted small">No items yet — search the inventory above, or add a custom line.</div>';
      $$('[data-q]', m).forEach((x) => (x.onchange = () => (lines[x.dataset.q].qty = Number(x.value))));
      $$('[data-c]', m).forEach((x) => (x.onchange = () => (lines[x.dataset.c].unit_price = Number(x.value))));
      $$('[data-r]', m).forEach((x) => (x.onclick = () => { lines.splice(x.dataset.r, 1); draw(); }));
    };
    $('#iq', m).oninput = (e) => {
      const q = e.target.value.toLowerCase();
      const hits = q ? all.filter((x) => `${x.name} ${x.sku} ${x.category}`.toLowerCase().includes(q)).slice(0, 8) : [];
      $('#ir', m).innerHTML = hits.map((x) => `<div class="row" style="justify-content:space-between;padding:4px 0"><span>${esc(x.name)} <span class="muted small">${money(x.price)} · ${x.stock} in stock</span></span><button class="btn sm" data-a="${x.id}">Add</button></div>`).join('');
      $$('[data-a]', m).forEach((b) => (b.onclick = () => { const x = all.find((y) => y.id == b.dataset.a); lines.push({ item_id: x.id, description: x.name, qty: 1, unit_price: x.price }); draw(); }));
    };
    $('#cadd', m).onclick = act(async () => {
      const d = $('#cd', m).value.trim(); const p = Number($('#cp', m).value);
      if (!d) throw new Error('Type a description for the custom item');
      if (!(p >= 0)) throw new Error('Type a price for the custom item');
      lines.push({ description: d, qty: 1, unit_price: p }); $('#cd', m).value = ''; $('#cp', m).value = ''; draw();
    });
    $('#save', m).onclick = act(async () => { if (!lines.length) throw new Error('Add at least one item'); for (const l of lines) await POST(`/invoices/${i.id}/lines`, l); closeModal(); toast('Item added'); pageInvoice(el, id); });
    draw();
  };
}

// ------------------------------------------------------------------ purchase orders + Parts4Cells
async function pagePOs(el) {
  const [allPos, reorder] = await Promise.all([GET('/purchase-orders'), GET('/parts-order-list')]);
  const ticketPos = allPos.filter((p) => p.source === 'ticket_parts' && !['received', 'cancelled'].includes(p.status));
  const pos = allPos.filter((p) => p.source !== 'ticket_parts' || ['received', 'cancelled'].includes(p.status));
  const partStatus = (st) => ({ draft: 'À commander', ordered: 'Commandé', partial: 'Reçu en partie' }[st] || st);
  el.innerHTML = pageTop('Purchase orders', '<button class="btn primary" id="new">+ New PO</button>') + `
  ${reorder.length || S.p4c_enabled ? `<div class="card ${S.p4c_enabled ? 'p4c' : ''}" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">${S.p4c_enabled ? 'Reorder from Parts4Cells' : 'Reorder low-stock parts'}</h2><div class="small muted">${reorder.length} item${reorder.length === 1 ? '' : 's'} at or below the low-stock level.${S.p4c_enabled ? ' Wholesale phone parts, shipped from Houston, TX.' : ''}</div></div>
    ${reorder.length ? '<div class="row"><button class="btn" id="csv">Download order list</button><button class="btn primary" id="mkpo">Create PO for all</button></div>' : ''}</div>
    ${reorder.length ? `<table style="margin-top:10px"><tr><th>Item</th><th class="right">Stock</th><th class="right">Suggested qty</th><th></th></tr>${reorder.map((r) => `<tr><td>${esc(r.name)}<div class="small muted mono">${esc(r.supplier_sku || r.sku)}</div></td><td class="right">${r.stock} / ${r.min_stock}</td><td class="right"><b>${r.suggested_qty}</b></td><td class="right">${r.parts4cells_url ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(r.parts4cells_url)}">Find on Parts4Cells ↗</a>` : esc(r.supplier || '')}</td></tr>`).join('')}</table>` : ''}</div>` : ''}
  <div class="card" style="margin-bottom:14px"><h2>Pièces à commander (tickets)</h2>
    ${ticketPos.length ? `<table><tr><th>PO</th><th>Fournisseur</th><th>Statut</th><th>Créé</th><th class="right">Lignes</th><th class="right">Total</th></tr>${ticketPos.map((p) => `<tr class="click" data-href="#/purchase-orders/${p.id}"><td class="mono">${esc(p.number)}</td><td>${esc(p.supplier)}</td><td><span class="pill ${p.status === 'draft' ? 'bad' : 'ok'}">${esc(partStatus(p.status))}</span></td><td>${d(p.created_at)}</td><td class="right">${p.line_count}</td><td class="right">${money(p.total)}</td></tr>`).join('')}</table>` : '<div class="empty">Aucune pièce à commander. Sur un ticket de réparation, le bouton « Pièce à commander » envoie la pièce ici.</div>'}
    <div class="small muted" style="margin-top:6px">Un bon par fournisseur : ouvre-le pour voir les pièces et leur ticket/client, marque-le « Commandé » quand la commande est passée, puis « Receive » à la réception (le stock entre à ce moment-là seulement).</div></div>
  <div class="card" style="margin-bottom:14px"><h2>Trouver chez le fournisseur</h2>
    <div class="row"><input class="grow" id="supq" placeholder="Produit cherché : écran iPhone 13, SKU…"><a class="btn primary" id="mslink" target="_blank" rel="noopener" href="https://www.mobilesentrix.ca/catalogsearch/result/?q=">Chercher MobileSentrix ↗</a><a class="btn" id="mtech" target="_blank" rel="noopener" href="https://mtech-ecom.kyo.digital/">Chercher chez MTech ↗</a></div>
    <div class="small muted" style="margin-top:6px">Les boutons ouvrent la recherche du produit sur le site du fournisseur (tu te connectes là-bas avec ton compte). Astuce : colle ensuite le lien de la page du produit dans le champ « Lien du produit » de l'article, il réapparaîtra ici sur le bon de commande.</div></div>
  <div class="card">${pos.length ? `<table><tr><th>PO</th><th>Supplier</th><th>Status</th><th>Created</th><th class="right">Lines</th><th class="right">Total</th></tr>${pos.map((p) => `<tr class="click" data-href="#/purchase-orders/${p.id}"><td class="mono">${esc(p.number)}</td><td>${esc(p.supplier)}</td><td>${statusPill(p.status)}</td><td>${d(p.created_at)}</td><td class="right">${p.line_count}</td><td class="right">${money(p.total)}</td></tr>`).join('')}</table>` : '<div class="empty">No purchase orders yet.</div>'}</div>`;
  bindRows(el);
  const supLinks = () => {
    const q = encodeURIComponent($('#supq').value.trim());
    $('#mslink').href = 'https://www.mobilesentrix.ca/catalogsearch/result/?q=' + q;
    $('#mtech').href = 'https://mtech-ecom.kyo.digital/?s=' + q;
  };
  $('#supq').oninput = supLinks;
  $('#supq').onkeydown = (e) => { if (e.key === 'Enter') { supLinks(); window.open($('#mslink').href, '_blank', 'noopener'); } };
  if ($('#csv')) $('#csv').onclick = () => {
    const csv = [`name,sku,supplier_sku,in_stock,order_qty${S.p4c_enabled ? ',parts4cells_link' : ''}`, ...reorder.map((r) => [r.name, r.sku, r.supplier_sku, r.stock, r.suggested_qty, ...(S.p4c_enabled ? [r.parts4cells_url] : [])].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `${S.p4c_enabled ? 'parts4cells-' : ''}order-${today()}.csv`; a.click();
  };
  if ($('#mkpo')) $('#mkpo').onclick = act(async () => { const po = await POST('/purchase-orders', { supplier: S.p4c_enabled ? 'Parts4Cells' : '', lines: reorder.map((r) => ({ item_id: r.item_id, qty: r.suggested_qty })) }); location.hash = '#/purchase-orders/' + po.id; });
  $('#new').onclick = async () => {
    const lines = [];
    const all = (await GET('/items')).filter((i) => i.kind !== 'service');
    const m = modal(`<h2>New purchase order</h2>${field('Supplier', inp('supplier', S.p4c_enabled ? 'Parts4Cells' : '', 'id="sup" list="sup2" placeholder="Supplier name"'))}<datalist id="sup2"><option value="MobileSentrix"><option value="MTech">${S.p4c_enabled ? '<option value="Parts4Cells">' : ''}</datalist>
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
    <table style="margin-top:10px"><tr><th>Item</th><th>Supplier SKU</th><th class="right">Ordered</th><th class="right">Received</th><th class="right">Unit cost</th><th class="right">Amount</th></tr>${p.lines.map((l) => `<tr><td>${esc(l.name)}${l.ticket_number ? `<div class="small muted">Ticket <a href="#/tickets/${l.ticket_id}">${esc(l.ticket_number)}</a>${l.customer_name ? ' · ' + esc(l.customer_name) : ''}</div>` : ''}</td><td class="mono">${esc(l.supplier_sku)}${l.supplier_url ? ` <a target="_blank" rel="noopener" href="${esc(l.supplier_url)}">Produit ↗</a>` : ''}</td><td class="right">${l.qty}</td><td class="right">${l.received_qty}</td><td class="right">${money(l.unit_cost)}</td><td class="right">${money(l.qty * l.unit_cost)}</td></tr>`).join('')}
    <tr><td colspan="5"><b>Total</b></td><td class="right"><b>${money(p.total)}</b></td></tr></table></div>`;
  if ($('#ord')) $('#ord').onclick = act(async () => { await POST(`/purchase-orders/${id}/status`, { status: 'ordered' }); pagePO(el, id); });
  if ($('#rcv')) $('#rcv').onclick = () => {
    const m = modal(`<h2>Receive items</h2><form id="rf"><table>${p.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="muted right">${l.received_qty}/${l.qty}</td><td style="width:90px"><input type="number" data-l="${l.id}" value="${l.qty - l.received_qty}" min="0"></td></tr>`).join('')}</table><div style="margin-top:10px"><button class="btn primary">Receive into stock</button></div></form>`);
    $('#rf', m).onsubmit = act(async () => { await POST(`/purchase-orders/${id}/receive`, { lines: $$('[data-l]', m).map((x) => ({ line_id: Number(x.dataset.l), qty: Number(x.value) })).filter((x) => x.qty) }); closeModal(); toast('Stock updated'); pagePO(el, id); });
  };
  $('#printdoc').onclick = () => printHTML(`<div class="doc">${docHead('Purchase order', p.number, p.created_at)}<p><b>Supplier:</b> ${esc(p.supplier)}</p><table><tr><th>Item</th><th>Supplier SKU</th><th>Qty</th><th>Unit</th></tr>${p.lines.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.supplier_sku)}</td><td>${l.qty}</td><td>${money(l.unit_cost)}</td></tr>`).join('')}</table><p><b>Total ${money(p.total)}</b></p></div>`);
}

// ------------------------------------------------------------------ appointments
// Badge shown in the planner for where a booking came from.
function apptSourcePill(source) {
  if (source === 'ai') return '<span class="pill brand">AI</span>';
  if (source === 'web') return '<span class="pill brand">Site web</span>';
  return '';
}

async function pageAppointments(el) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const from = localDate(start);
  const to = localDate(start, 13);
  const rows = await GET(`/appointments?from=${from}&to=${to}`);
  const days = [...Array(14)].map((_, i) => localDate(start, i));
  el.innerHTML = pageTop('Appointments', '<button class="btn primary" id="new">+ Book appointment</button>') + `<div class="grid g2">${days.map((day) => { const list = rows.filter((a) => a.starts_at.slice(0, 10) === day); return `<div class="card"><h3>${new Date(day + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</h3>${list.map((a) => `<div class="note row" style="justify-content:space-between;${a.status === 'done' ? 'opacity:.55' : ''}"><div>${a.status === 'done' ? '<span class="pill ok">done</span> ' : ''}<b>${esc(a.starts_at.slice(11, 16))}</b> ${esc(a.title)} ${apptSourcePill(a.source)}<div class="small muted">${esc(a.customer_name || '')} ${esc(a.customer_phone || '')} ${esc(a.notes)}</div></div><div class="row">${a.status === 'done' ? '' : `<button class="btn sm" data-done="${a.id}">Done</button>`}<button class="btn sm danger" data-cx="${a.id}">✕</button></div></div>`).join('') || '<div class="muted small">—</div>'}</div>`; }).join('')}</div>`;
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
  <div class="row" id="rr" style="margin-bottom:12px">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['last30', '30 days']].map(([k, l]) => `<button type="button" class="btn sm" data-range="${k}">${l}</button>`).join('')}</div>
  <div class="grid g4"><div class="card stat"><div class="n">${money(r.sales.revenue)}</div><div class="l">Collected (incl. tax)</div></div><div class="card stat"><div class="n">${money(r.sales.gross_profit)}</div><div class="l">Gross profit</div></div>
    <div class="card stat"><div class="n">${r.tickets_closed}<span class="muted" style="font-size:14px"> / ${r.tickets_created}</span></div><div class="l">Tickets closed / created</div></div><div class="card stat"><div class="n">${money(r.inventory_value)}</div><div class="l">Inventory value (cost)</div></div></div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Daily collected</h2>${r.daily.map((x) => `<div class="row small" style="margin:3px 0"><span style="width:84px">${d(x.day)}</span><div class="grow"><div class="bar" style="width:${(x.revenue / max) * 100}%"></div></div><span style="width:80px" class="right">${money(x.revenue)}</span></div>`).join('') || '<div class="muted">Nothing collected in range.</div>'}<p class="small muted" style="margin-bottom:0">Each deposit and payment counts on the day it was taken — a deposit counts at check-in, only the balance at pickup.</p></div>
    <div class="card"><h2>Payments by method</h2><table>${r.payments_by_method.map((p) => `<tr><td>${esc(p.method)}</td><td class="right">${money(p.amount)}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table>
      <h2 style="margin-top:14px">Summary</h2><table><tr><td>Invoices</td><td class="right">${r.sales.invoices}</td></tr><tr><td>Invoiced (incl. tax)</td><td class="right">${money(r.sales.invoiced ?? r.sales.revenue)}</td></tr><tr><td>Tax on invoices</td><td class="right">${money(r.sales.tax)}</td></tr>${(r.sales.tax2 || 0) > 0 ? `<tr><td>&nbsp;&nbsp;${esc(S.tax_label || 'Tax 1')}</td><td class="right">${money(r.sales.tax1)}</td></tr><tr><td>&nbsp;&nbsp;${esc(S.tax_label_2 || 'Tax 2')}</td><td class="right">${money(r.sales.tax2)}</td></tr>` : ''}<tr><td>Cost of goods</td><td class="right">${money(r.sales.cogs)}</td></tr><tr><td>Outstanding balances</td><td class="right">${money(r.sales.outstanding)}</td></tr></table></div>
    <div class="card"><h2>Top devices repaired</h2><table>${r.top_repairs.map((x) => `<tr><td>${esc(x.device)}</td><td class="right">${x.n}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</table></div>
    <div class="card"><h2>Top sellers</h2><table>${r.top_items.map((x) => `<tr><td>${esc(x.description)}</td><td class="right">${x.qty}</td><td class="right">${money(x.revenue)}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</table></div>
    <div class="card"><h2>Open tickets by status</h2><table>${r.tickets_by_status.filter((x) => !S.closed_statuses.includes(x.status)).map((x) => `<tr><td>${statusPill(x.status)}</td><td class="right">${x.n}</td></tr>`).join('')}</table>
      ${r.deposits_held ? `<p class="small muted" style="margin-bottom:0">Deposits held on open tickets: <b>${money(r.deposits_held)}</b></p>` : ''}</div>
    <div class="card"><h2>Inventory value by category</h2><table><tr><th>Category</th><th class="right">Items</th><th class="right">Units</th><th class="right">Value (cost)</th></tr>${(r.inventory_by_category || []).map((x) => `<tr><td>${esc(x.category)}</td><td class="right">${x.items}</td><td class="right">${x.units}</td><td class="right">${money(x.value)}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}<tr><td><b>Total</b></td><td></td><td></td><td class="right"><b>${money(r.inventory_value)}</b></td></tr></table></div>
  </div>
  <div class="card" style="margin-top:14px"><h2>Profit by repair type</h2>${r.by_repair_type.length ? `<div class="table-wrap"><table><tr><th>Repair type</th><th class="right">Jobs</th><th class="right">Revenue</th><th class="right">Parts cost</th><th class="right">Profit</th><th class="right">Per job</th><th class="right">Margin</th></tr>
    ${r.by_repair_type.map((x) => `<tr><td>${esc(x.repair_type)}</td><td class="right">${x.jobs}</td><td class="right">${money(x.revenue)}</td><td class="right">${money(x.cost)}</td><td class="right"><b>${money(x.profit)}</b></td><td class="right">${money(x.profit_per_job)}</td><td class="right">${x.margin_pct}%</td></tr>`).join('')}</table></div>` : '<div class="muted">No invoiced repairs in this range. Set a repair type on tickets to see this breakdown.</div>'}
    <p class="small muted" style="margin-bottom:0">Revenue is before tax and after discounts, from invoiced repair tickets.</p></div>
  <div class="card" style="margin-top:14px"><h2>Technicians</h2>${r.by_technician.length ? `<div class="table-wrap"><table><tr><th>Technician</th><th class="right">Closed</th><th class="right">Hours logged</th><th class="right">Revenue</th><th class="right">Profit</th><th class="right">Revenue / hour</th><th class="right">Commission</th></tr>
    ${r.by_technician.map((x) => `<tr><td>${esc(x.tech)}</td><td class="right">${x.closed}</td><td class="right">${x.hours}</td><td class="right">${money(x.revenue)}</td><td class="right">${money(x.profit)}</td><td class="right">${x.hours ? money(x.revenue / x.hours) : '—'}</td><td class="right">${x.commission_rate ? `<b>${money(x.commission)}</b> <span class="small muted">(${x.commission_rate}% of ${esc(x.commission_basis)})</span>` : '<span class="muted small">no rate set</span>'}</td></tr>`).join('')}</table></div>` : '<div class="muted">—</div>'}
    <p class="small muted" style="margin-bottom:0">Set commission rates in Settings → Users, and choose profit or revenue as the basis in Settings → Tickets.</p></div>`;
  $('#rf').onsubmit = (e) => { e.preventDefault(); location.hash = '#/reports?' + new URLSearchParams(form(e.target)); };
  // Period shortcuts: same navigation as Apply, with "today" in the shop's
  // time zone (the browser may be elsewhere). The shortcut whose range
  // matches the range on screen is marked active.
  let todayStr = today();
  if (S.timezone) { try { todayStr = tzToday(new Date(), S.timezone); } catch { todayStr = today(); } }
  $$('#rr [data-range]').forEach((b) => {
    const range = reportRange(todayStr, b.dataset.range);
    if (range.from === r.from && range.to === r.to) b.classList.add('on');
    b.onclick = () => { location.hash = '#/reports?from=' + range.from + '&to=' + range.to; };
  });
  $('#csv').onclick = () => { const q2 = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`; const csv = ['day,invoices,collected', ...r.daily.map((x) => `${x.day},${x.invoices},${Number(x.revenue).toFixed(2)}`), '', 'repair_type,jobs,revenue,parts_cost,profit,margin_pct', ...r.by_repair_type.map((x) => [x.repair_type, x.jobs, x.revenue, x.cost, x.profit, x.margin_pct].map(q2).join(',')), '', 'technician,closed,hours,revenue,profit,commission', ...r.by_technician.map((x) => [x.tech, x.closed, x.hours, x.revenue, x.profit, x.commission].map(q2).join(','))].join('\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `sales-${r.from}-${r.to}.csv`; a.click(); };
}

// ------------------------------------------------------------------ settings
async function pageSettings(el, tab = 'store') {
  const tabs = [['store', 'Store'], ['tickets', 'Tickets'], ['users', 'Users'], ['ai', 'AI & API'], ['integrations', 'Webhooks'], ['parts', 'Parts4Cells']];
  el.innerHTML = pageTop('Settings') + `<div class="tabs">${tabs.map(([k, l]) => `<a href="#/settings/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div><div id="tab"></div>`;
  const t = $('#tab');
  const saveForm = (f, fields) => act(async (e) => { const v = form(e.target); const patch = {}; for (const k of fields) patch[k] = v[k]; S = await PUT('/settings', patch); refreshLogo(); toast('Saved'); });
  if (tab === 'store') {
    t.innerHTML = `<form class="card" id="sf"><div class="grid g2">${field('Store name', inp('store_name', S.store_name))}${field('Phone', inp('store_phone', S.store_phone))}${field('Email', inp('store_email', S.store_email))}${field('Address', inp('store_address', S.store_address))}${field('Hours', inp('store_hours', S.store_hours))}${field('Currency (ISO code)', inp('currency', S.currency))}${field('Tax 1 %', inp('tax_rate', S.tax_rate, 'type="number" step="0.001" min="0"'))}${field('Tax 1 label', inp('tax_label', S.tax_label || 'Tax'))}${field('Tax 2 % (0 to disable)', inp('tax_rate_2', S.tax_rate_2 || 0, 'type="number" step="0.001" min="0"'))}${field('Tax 2 label', inp('tax_label_2', S.tax_label_2 || 'Tax 2'))}${field('Numéro TPS (factures)', inp('tax_number', S.tax_number || ''))}${field('Numéro TVQ (factures)', inp('tax_number_2', S.tax_number_2 || ''))}${field('Time zone (for reports and “today”)', inp('timezone', S.timezone, 'list="tzs" placeholder="America/Chicago"') + `<datalist id="tzs">${(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).map((z) => `<option value="${z}">`).join('')}</datalist>`)}${field('Public URL (for tracking links)', inp('public_url', S.public_url, 'placeholder="https://repairs.myshop.com"'))}</div>
      ${field('Terms & conditions (shown at signature and on receipts)', `<textarea name="terms">${esc(S.terms)}</textarea>`)}
      ${field('Point-of-sale sections (one per line — shown as buttons above the products)', `<textarea name="pos_sections" rows="5">${esc((S.pos_sections || []).join('\n'))}</textarea>`)}<button class="btn primary">Save</button></form>`;
    $('#sf').onsubmit = act(async (e) => { const v = form(e.target); const lines = v.pos_sections.split('\n').map((x) => x.trim()).filter(Boolean); S = await PUT('/settings', { store_name: v.store_name, store_phone: v.store_phone, store_email: v.store_email, store_address: v.store_address, store_hours: v.store_hours, currency: v.currency, tax_rate: v.tax_rate, tax_rate_2: v.tax_rate_2, tax_label: v.tax_label, tax_label_2: v.tax_label_2, tax_number: v.tax_number, tax_number_2: v.tax_number_2, timezone: v.timezone, public_url: v.public_url, terms: v.terms, pos_sections: lines }); refreshLogo(); toast('Saved'); });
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
      <div class="card"><div class="row" style="justify-content:space-between"><h2>API keys</h2><span class="row"><input id="nkname" placeholder='Name this key (e.g. "Claude")' value="Claude" style="width:210px"><button class="btn primary" id="nk">+ Create key</button></span></div><div id="newkey"></div>
      ${keys.length ? `<table><tr><th>Name</th><th>Key</th><th>Last used</th><th></th></tr>${keys.map((k) => `<tr><td>${esc(k.name)}</td><td class="mono">${esc(k.prefix)}…</td><td>${k.last_used_at ? dt(k.last_used_at) : 'never'}</td><td class="right"><button class="btn sm danger" data-k="${k.id}">Revoke</button></td></tr>`).join('')}</table>` : '<div class="muted">No keys yet.</div>'}
      <p class="small muted">The same keys work for the REST API: <span class="mono">Authorization: Bearer orp_…</span> on any <span class="mono">/api/…</span> endpoint.</p></div></div>`;
    // The key name is typed in the inline field above, not in a native prompt():
    // prompt() dialogs are auto-dismissed by automated browsers and awkward on
    // mobile, so a key could not be created from them at all.
    $('#nk').onclick = act(async () => { const name = $('#nkname').value.trim(); if (!name) return; const k = await POST('/api-keys', { name }); await pageSettings(el, 'ai'); $('#newkey').innerHTML = `<div class="card p4c" style="margin:10px 0"><b>Copy now — it won't be shown again.</b><div class="code" style="margin-top:6px">MCP URL: ${esc(base)}/mcp/${esc(k.key)}\nKey: ${esc(k.key)}</div><p class="small muted" style="margin:6px 0">Prefer the header form (Authorization: Bearer …) where your AI client supports it — URLs can end up in logs.</p><button class="btn sm" id="cp">Copy MCP URL</button></div>`; $('#cp').onclick = () => navigator.clipboard.writeText(`${base}/mcp/${k.key}`).then(() => toast('Copied')); });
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
