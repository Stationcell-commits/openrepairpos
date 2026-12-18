// Google Wallet loyalty pass (Android), optional and off unless the shop
// configures its own Google Wallet issuer credentials in the environment:
//   GOOGLE_WALLET_ISSUER_ID            numeric issuer id from the Google Pay & Wallet console
//   GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL  service account authorized as Developer on the issuer
//   GOOGLE_WALLET_PRIVATE_KEY          that service account's PEM private key (\n-escaped is fine)
//   GOOGLE_WALLET_LOGO_URL             optional public https square logo (defaults to <public_url>/wallet-logo.png)
//   GOOGLE_WALLET_HERO_URL             optional public https hero banner (defaults to <public_url>/wallet-hero-points.png)
//   GOOGLE_WALLET_CLASS_SUFFIX         optional, defaults to "loyalty_card"
// No new dependency: JWTs are signed RS256 with WebCrypto, which exists on
// both Node.js and Cloudflare Workers. The class and the customer's object
// ride inside the signed "save" JWT, so Google creates them when the
// customer taps "Add to Google Wallet"; later balance changes are pushed
// with the Wallet REST API (PATCH loyaltyObject). Nothing is sent to Google
// until the shop sets the variables above.
const API = 'https://walletobjects.googleapis.com/walletobjects/v1';

function config() {
  const issuerId = String(process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
  const email = String(process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL || '').trim();
  const privateKey = String(process.env.GOOGLE_WALLET_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (!issuerId || !email || !privateKey) return null;
  const suffix = String(process.env.GOOGLE_WALLET_CLASS_SUFFIX || 'loyalty_card').replace(/[^\w.-]/g, '_');
  return { issuerId, email, privateKey, classId: `${issuerId}.${suffix}` };
}
const configured = () => !!config();

const b64url = (buf) => Buffer.from(buf).toString('base64url');

async function signJwt(claims, cfg) {
  const pem = cfg.privateKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Buffer.from(pem, 'base64');
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const input = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

// One template for every customer. reviewStatus UNDER_REVIEW is required
// while the issuer is in demo mode; Google flips it on approval.
function loyaltyClass(settings, cfg, origin) {
  const base = origin ? origin.replace(/\/$/, '') : '';
  // Square icon-only logo: Google crops the program logo into a circle, so a
  // wide wordmark gets squeezed. wallet-logo.png is square with margin.
  const logo = String(process.env.GOOGLE_WALLET_LOGO_URL || '').trim()
    || (base ? `${base}/wallet-logo.png` : '');
  const hero = String(process.env.GOOGLE_WALLET_HERO_URL || '').trim()
    || (base ? `${base}/wallet-hero-points.png` : '');
  const issuer = /^stationcell$/i.test(String(settings.store_name || '').trim())
    ? 'StationCell' : (settings.store_name || 'StationCell');
  const cls = {
    id: cfg.classId,
    issuerName: issuer,
    // Short program name: Wallet renders it as the big card title.
    programName: 'Fidélité',
    reviewStatus: 'UNDER_REVIEW',
    hexBackgroundColor: '#111111',
    localizedIssuerName: { defaultValue: { language: 'fr-CA', value: issuer } },
    localizedProgramName: { defaultValue: { language: 'fr-CA', value: 'Fidélité' } },
    textModulesData: [{
      header: 'Comment ça marche',
      body: 'Nouvelle inscription : 10 % de rabais sur ton premier achat, jusqu’à 20 $. Ensuite, 1 $ dépensé avant taxes = 1 point, réparations comprises. 100 points = 10 $ de rabais sur un prochain achat ou une réparation en boutique. Rabais appliqué avant taxes.',
    }],
  };
  if (/^https:\/\//.test(logo)) cls.programLogo = { sourceUri: { uri: logo }, contentDescription: { defaultValue: { language: 'fr-CA', value: issuer } } };
  if (/^https:\/\//.test(hero)) cls.heroImage = { sourceUri: { uri: hero }, contentDescription: { defaultValue: { language: 'fr-CA', value: `${issuer} — 1 $ = 1 point, 100 points = 10 $` } } };
  return cls;
}

// One pass per customer, keyed by the unguessable loyalty code (never the
// phone number). Points balance first, redeemable dollars second. The v4
// object id (and the loyalty_card_v3 class suffix in wrangler.jsonc) force
// Google to pick up the points design instead of the old stamp card.
function loyaltyObject(customer, loyalty, cfg, origin) {
  const page = origin ? `${origin.replace(/\/$/, '')}/loyalty/${customer.loyalty_code}` : '';
  const obj = {
    id: `${cfg.issuerId}.loyalty_v5_${customer.loyalty_code}`,
    classId: cfg.classId,
    state: 'ACTIVE',
    accountId: customer.loyalty_code,
    accountName: customer.first_name || 'Client',
    loyaltyPoints: { label: 'Points', balance: { string: `${loyalty.points} pts` } },
    secondaryLoyaltyPoints: { label: 'Rabais disponible', balance: { string: `${Number(loyalty.redeemable || 0).toFixed(2)} $` } },
  };
  if (loyalty.welcome_discount_available) {
    obj.textModulesData = [{
      header: 'Rabais de bienvenue',
      body: '10 % de rabais sur ton premier achat, jusqu’à 20 $, une seule fois. Présente cette carte à la caisse; non cumulable avec un rabais en points.',
    }];
  }
  if (page) {
    obj.barcode = { type: 'CODE_128', value: customer.loyalty_code, alternateText: 'Présentez ce code-barres à la caisse' };
    obj.linksModuleData = { uris: [{ uri: page, description: 'Voir ma carte de fidélité', id: 'loyalty_page' }] };
  }
  return obj;
}

// The signed link behind the "Ajouter à Google Wallet" button. The balance
// inside is current at click time.
async function saveUrl(customer, loyalty, settings, origin) {
  const cfg = config();
  if (!cfg || !customer?.loyalty_code) return null;
  const claims = {
    iss: cfg.email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: origin ? [origin] : [],
    payload: {
      loyaltyClasses: [loyaltyClass(settings, cfg, origin)],
      loyaltyObjects: [loyaltyObject(customer, loyalty, cfg, origin)],
    },
  };
  return `https://pay.google.com/gp/v/save/${await signJwt(claims, cfg)}`;
}

let tokenCache = { token: '', exp: 0 };
async function accessToken(cfg) {
  if (tokenCache.token && tokenCache.exp > Date.now() + 60e3) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt({
    iss: cfg.email, scope: 'https://www.googleapis.com/auth/wallet_object.issuer',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }, cfg);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Google Wallet auth failed (${r.status})`);
  const j = await r.json();
  tokenCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return tokenCache.token;
}

// Push the current points balance to a pass the customer already saved.
// A 404 just means they never saved it — not an error.
async function syncObject(customer, loyalty, settings, origin) {
  const cfg = config();
  if (!cfg || !customer?.loyalty_code) return false;
  const obj = loyaltyObject(customer, loyalty, cfg, origin);
  const r = await fetch(`${API}/loyaltyObject/${encodeURIComponent(obj.id)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${await accessToken(cfg)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(obj), signal: AbortSignal.timeout(10000),
  });
  if (r.status === 404) return false;
  if (!r.ok) throw new Error(`Google Wallet update failed (${r.status})`);
  return true;
}

module.exports = { configured, saveUrl, syncObject, loyaltyClass, loyaltyObject, signJwt, config };
