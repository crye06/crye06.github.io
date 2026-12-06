// Freshline payments helper: a Cloudflare Worker that talks to Stripe for the CRM.
//
// Why this exists: charging a saved card needs your Stripe secret key, and a secret key
// must never be put in a website. This small helper keeps the key on Cloudflare and only
// answers requests from people signed in to the CRM with an allowed Google account.
//
// Setup (see the setup guide PDF): paste this whole file into a new Cloudflare Worker,
// then add these under Settings > Variables and secrets:
//   STRIPE_SECRET_KEY    (type: Secret)  your Stripe secret key, sk_test_... or sk_live_...
//   FIREBASE_PROJECT_ID  (type: Text)    your Firebase project ID, like freshline-crm
//   ALLOWED_EMAILS       (type: Text)    ryecaydin00@gmail.com,freshlinecleaningco@gmail.com
// Optional:
//   SITE_URL             (type: Text)    https://www.freshlinecleaningco.com
//   ALLOWED_ORIGINS      (type: Text)    https://www.freshlinecleaningco.com,https://freshlinecleaningco.com

const STRIPE_API = 'https://api.stripe.com/v1';
const STRIPE_VERSION = '2024-06-20';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_CHARGE_CENTS = 300000; // $3,000 safety cap per charge

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigins = String(env.ALLOWED_ORIGINS || 'https://www.freshlinecleaningco.com,https://freshlinecleaningco.com')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin'
    };
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method === 'GET') return reply({ ok: true, service: 'freshline-payments' });
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
    if (!env.STRIPE_SECRET_KEY || !env.FIREBASE_PROJECT_ID) {
      return reply({ error: 'The payments helper is missing STRIPE_SECRET_KEY or FIREBASE_PROJECT_ID in its Cloudflare settings.' }, 500);
    }

    let user;
    try {
      const auth = request.headers.get('Authorization') || '';
      user = await verifyFirebaseToken(auth.replace(/^Bearer\s+/i, ''), env);
    } catch (err) {
      return reply({ error: 'Sign in to the CRM with an allowed Google account.', detail: err.message }, 401);
    }

    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
    const site = String(env.SITE_URL || 'https://www.freshlinecleaningco.com').replace(/\/+$/, '');

    try {
      switch (path) {
        case '/health': {
          await stripe(env, 'GET', '/customers', { limit: 1 });
          return reply({ ok: true, mode: /_live_/.test(env.STRIPE_SECRET_KEY) ? 'live' : 'test', email: user.email });
        }
        case '/setup-link': {
          const customerId = await ensureCustomer(env, body);
          const session = await stripe(env, 'POST', '/checkout/sessions', {
            mode: 'setup',
            customer: customerId,
            payment_method_types: ['card'],
            success_url: `${site}/crm/done.html?s=card`,
            cancel_url: `${site}/crm/done.html?s=cancel`,
            metadata: { clientId: str(body.clientId) },
            setup_intent_data: { metadata: { clientId: str(body.clientId) } }
          });
          return reply({ ok: true, customerId, url: session.url, sessionId: session.id, expiresAt: session.expires_at });
        }
        case '/card': {
          if (!body.customerId) return reply({ error: 'No Stripe customer for this client yet.' }, 400);
          const card = await defaultCard(env, body.customerId);
          return reply({ ok: true, card });
        }
        case '/charge': {
          const amount = Math.round(Number(body.amountCents));
          if (!body.customerId) return reply({ error: 'This client has no card on file yet.' }, 400);
          if (!Number.isInteger(amount) || amount < 50) return reply({ error: 'The amount must be at least $0.50.' }, 400);
          if (amount > MAX_CHARGE_CENTS) return reply({ error: 'That amount is over the $3,000 safety limit. Charge it in the Stripe dashboard instead.' }, 400);
          const card = await defaultCard(env, body.customerId);
          if (!card) return reply({ error: 'This client has no card on file yet.' }, 400);
          try {
            const pi = await stripe(env, 'POST', '/payment_intents', {
              amount, currency: 'usd', customer: body.customerId, payment_method: card.id,
              off_session: true, confirm: true,
              description: str(body.description).slice(0, 500) || 'House cleaning',
              metadata: { jobId: str(body.jobId), clientId: str(body.clientId) }
            }, `charge-${str(body.jobId)}-${amount}`);
            return reply({ ok: pi.status === 'succeeded', status: pi.status, id: pi.id, amountCents: pi.amount, card });
          } catch (err) {
            if (err.code === 'authentication_required') {
              return reply({ error: 'The bank wants the customer to approve this charge. Send them a payment link instead.', code: err.code }, 402);
            }
            if (err.code === 'card_declined' || err.code === 'expired_card' || err.code === 'insufficient_funds') {
              return reply({ error: `The card was declined (${err.declineCode || err.code}). Ask for another card or send a payment link.`, code: err.code }, 402);
            }
            throw err;
          }
        }
        case '/pay-link': {
          const amount = Math.round(Number(body.amountCents));
          if (!Number.isInteger(amount) || amount < 50 || amount > MAX_CHARGE_CENTS) return reply({ error: 'The amount must be between $0.50 and $3,000.' }, 400);
          const customerId = await ensureCustomer(env, body);
          const session = await stripe(env, 'POST', '/checkout/sessions', {
            mode: 'payment',
            customer: customerId,
            payment_method_types: ['card'],
            line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: amount, product_data: { name: str(body.description).slice(0, 200) || 'House cleaning' } } }],
            payment_intent_data: { setup_future_usage: 'off_session', metadata: { jobId: str(body.jobId), clientId: str(body.clientId) } },
            metadata: { jobId: str(body.jobId), clientId: str(body.clientId) },
            success_url: `${site}/crm/done.html?s=paid`,
            cancel_url: `${site}/crm/done.html?s=cancel`
          });
          return reply({ ok: true, customerId, url: session.url, sessionId: session.id, expiresAt: session.expires_at });
        }
        case '/session': {
          if (!body.sessionId) return reply({ error: 'Missing sessionId' }, 400);
          const s = await stripe(env, 'GET', `/checkout/sessions/${encodeURIComponent(body.sessionId)}`);
          return reply({ ok: true, status: s.status, paymentStatus: s.payment_status, paymentIntent: s.payment_intent, customerId: s.customer, amountCents: s.amount_total });
        }
        default:
          return reply({ error: 'Unknown request' }, 404);
      }
    } catch (err) {
      return reply({ error: err.message || 'Stripe request failed', code: err.code || null }, err.status && err.status < 500 ? 400 : 502);
    }
  }
};

const str = (v) => (v === undefined || v === null ? '' : String(v));

async function ensureCustomer(env, body) {
  if (body.customerId) {
    try {
      const c = await stripe(env, 'GET', `/customers/${encodeURIComponent(body.customerId)}`);
      if (!c.deleted) return c.id;
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  const c = await stripe(env, 'POST', '/customers', {
    name: str(body.name).slice(0, 200) || undefined,
    email: /@/.test(str(body.email)) ? str(body.email) : undefined,
    phone: str(body.phone) || undefined,
    metadata: { clientId: str(body.clientId), source: 'Freshline CRM' }
  });
  return c.id;
}

async function defaultCard(env, customerId) {
  const cust = await stripe(env, 'GET', `/customers/${encodeURIComponent(customerId)}`);
  if (cust.deleted) return null;
  const list = await stripe(env, 'GET', `/customers/${encodeURIComponent(customerId)}/payment_methods`, { type: 'card', limit: 20 });
  const cards = list.data || [];
  if (!cards.length) return null;
  const defId = cust.invoice_settings && cust.invoice_settings.default_payment_method;
  let pm = cards.find((c) => c.id === defId) || cards[0];
  if (pm.id !== defId) {
    await stripe(env, 'POST', `/customers/${encodeURIComponent(customerId)}`, { invoice_settings: { default_payment_method: pm.id } });
  }
  return { id: pm.id, brand: pm.card.brand, last4: pm.card.last4, expMonth: pm.card.exp_month, expYear: pm.card.exp_year };
}

async function stripe(env, method, path, params, idempotencyKey) {
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Stripe-Version': STRIPE_VERSION };
  let url = STRIPE_API + path;
  let body;
  if (params && method === 'GET') url += `?${formEncode(params)}`;
  else if (params) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = formEncode(params); }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(url, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = (data && data.error) || {};
    const err = new Error(e.message || `Stripe error ${res.status}`);
    err.status = res.status; err.code = e.code; err.declineCode = e.decline_code;
    throw err;
  }
  return data;
}

function formEncode(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => (typeof item === 'object' ? formEncode(item, `${key}[${i}]`, out) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(item)}`)));
    else if (typeof v === 'object') formEncode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return out.join('&');
}

/* ---------- Firebase sign-in check (verifies the Google-signed ID token) ---------- */
let jwksCache = { keys: null, until: 0 };

async function getJwks() {
  if (jwksCache.keys && Date.now() < jwksCache.until) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('Could not load Google sign-in keys');
  const data = await res.json();
  const m = /max-age=(\d+)/.exec(res.headers.get('Cache-Control') || '');
  jwksCache = { keys: data.keys || [], until: Date.now() + (m ? Number(m[1]) * 1000 : 3600000) };
  return jwksCache.keys;
}

function b64urlBytes(s) {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function verifyFirebaseToken(token, env) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('missing token');
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('bad algorithm');
  let jwk = (await getJwks()).find((k) => k.kid === header.kid);
  if (!jwk) { jwksCache.until = 0; jwk = (await getJwks()).find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('bad signature');
  const now = Math.floor(Date.now() / 1000);
  const project = String(env.FIREBASE_PROJECT_ID).trim();
  if (payload.aud !== project) throw new Error('wrong project');
  if (payload.iss !== `https://securetoken.google.com/${project}`) throw new Error('wrong issuer');
  if (!payload.exp || payload.exp < now - 30) throw new Error('expired');
  if (payload.iat && payload.iat > now + 300) throw new Error('issued in the future');
  if (!payload.sub) throw new Error('no user');
  if (payload.email_verified !== true) throw new Error('email not verified');
  const allowed = String(env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length || !allowed.includes(String(payload.email).toLowerCase())) throw new Error('email not allowed');
  return { uid: payload.sub, email: payload.email };
}
