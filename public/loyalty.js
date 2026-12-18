// Public loyalty-card balance page. The link/QR carries an unguessable code;
// the API returns only the first name and the loyalty numbers.
const esc = (v) => String(v ?? '').replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur) => { try { return new Intl.NumberFormat('fr-CA', { style: 'currency', currency: cur || 'CAD' }).format(Number(n) || 0); } catch { return (Number(n) || 0).toFixed(2) + ' $'; } };
const code = location.pathname.split('/').pop();
fetch('/api/loyalty/' + encodeURIComponent(code)).then((r) => r.ok ? r.json() : Promise.reject()).then((l) => {
  document.title = `${l.store.name} – Carte de fidélité`;
  const stamps = Array.from({ length: l.goal }, (_, i) => `<i class="${i < l.purchases ? 'done' : ''}">${i < l.purchases ? '✓' : i + 1}</i>`).join('');
  const left = l.goal - l.purchases;
  document.getElementById('app').innerHTML = `
    <h1>${esc(l.store.name)}</h1><p class="muted">Carte de fidélité de ${esc(l.first_name)}</p>
    <div class="card"><h2>Fidélité : ${l.purchases}/${l.goal} achats</h2>
      <div class="stamps">${stamps}</div>
      <p>${left > 0 ? `Plus que <b>${left} achat${left > 1 ? 's' : ''}</b> avant votre crédit de ${esc(money(l.reward, l.currency))}.` : ''}</p>
      ${l.credit > 0 ? `<div class="hr"></div><p>Crédit disponible</p><div class="credit">${esc(money(l.credit, l.currency))}</div><p class="muted">À appliquer sur votre prochain achat ou réparation en boutique.</p>` : ''}
      <p class="small muted">Réparations comprises : après ${l.goal} achats payés, vous recevez ${esc(money(l.reward, l.currency))} de crédit.</p>
      ${l.google_wallet_url ? `<div class="hr"></div><a class="walletbtn" href="${esc(l.google_wallet_url)}">Ajouter à Google Wallet</a><p class="small muted">Android : gardez votre carte de fidélité dans votre portefeuille Google, elle se met à jour après chaque achat.</p>` : ''}
      <div class="hr"></div><p><b>Présentez ce code-barres à la caisse</b></p>
      <div style="background:#fff;padding:10px;border:1px solid var(--line);border-radius:8px">${window.code128SVG ? window.code128SVG(code) : ''}<div style="text-align:center;font-family:monospace;letter-spacing:2px;margin-top:4px">${esc(code)}</div></div>
      <p class="small muted">On le scanne à chaque achat pour compter vos visites. Gardez cette page dans vos favoris ou sur votre écran d'accueil.</p>
    </div>
    <div class="card" style="margin-top:12px"><h2>Nous trouver</h2><p>${[l.store.phone, l.store.address].filter(Boolean).map(esc).join('<br>')}${l.store.hours ? `<br><span class="muted">${esc(l.store.hours)}</span>` : ''}</p></div>`;
}).catch(() => { document.getElementById('app').innerHTML = '<div class="card empty">Carte introuvable. Vérifiez le lien ou appelez la boutique.</div>'; });
