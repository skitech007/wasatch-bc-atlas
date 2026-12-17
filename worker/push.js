// Web Push from the Worker, no libraries: the message is encrypted for the phone (RFC 8291,
// aes128gcm) and the request signed with the app's VAPID key (RFC 8292), both with WebCrypto.
//
// The key is the VAPID_JWK secret: a P-256 private key as a JWK (`npx wrangler@4 secret put VAPID_JWK`).
// Subscriptions live in KV (binding SCORE) as push:sub:<sha-256 of the endpoint>.

const te = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

// Push services a subscription may point at; anything else is refused, so the Worker can't be
// used to send requests to other hosts
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some(r => r.test(u.hostname))
      && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16;
  } catch { return false; }
}
export const subKey = async endpoint => 'push:sub:' + b64u(await crypto.subtle.digest('SHA-256', te.encode(endpoint))).slice(0, 32);

// The public half, as the 65-byte point the browser's pushManager.subscribe wants
export function vapidPublic(env) {
  if (!env.VAPID_JWK) return null;
  const j = JSON.parse(env.VAPID_JWK);
  return b64u(cat(new Uint8Array([4]), unb64u(j.x), unb64u(j.y)));
}

async function vapidAuth(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_JWK);
  const key = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  // sub: a contact for the push service; the site's own address (RFC 8292 allows https: or mailto:)
  const body = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.SITE_URL || 'https://wasatch-bc-atlas.mattsanford.workers.dev' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapidPublic(env)}`;
}

const hkdf = async (salt, ikm, info, bytes) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bytes * 8));

// RFC 8291: one record, the payload then the 0x02 last-record delimiter. `local` and `salt` are only
// passed in to check against the RFC's worked example (tools/push_check.mjs)
export async function encrypt(sub, payload, local, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const uaPublic = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = local || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const ua = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = typeof payload === 'string' ? te.encode(payload) : payload;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(data, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]);   // record size 4096
  return cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

// Send one message; returns the push service's status (404 or 410: the subscription is gone)
export async function send(env, sub, msg, ttl = 12 * 3600) {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidAuth(env, sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'normal' },
    body: await encrypt(sub, JSON.stringify(msg)),
  });
  return r.status;
}

// Everyone subscribed; subscriptions the push service no longer knows are dropped
export async function sendAll(env, msg) {
  let sent = 0, gone = 0, failed = 0, cursor;
  do {
    const page = await env.SCORE.list({ prefix: 'push:sub:', cursor });
    await Promise.all(page.keys.map(async k => {
      const rec = await env.SCORE.get(k.name, 'json');
      if (!rec?.sub) return;
      try {
        const s = await send(env, rec.sub, msg);
        if (s === 404 || s === 410) { gone++; await env.SCORE.delete(k.name); } else if (s >= 200 && s < 300) sent++; else failed++;
      } catch { failed++; }
    }));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return { sent, gone, failed };
}

export { b64u, unb64u };
