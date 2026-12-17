// Checks worker/push.js without a phone:
//  1. encryption against RFC 8291's worked example (Appendix A), byte for byte
//  2. a whole send to a stand-in push service: the VAPID token verifies with the public key, and the
//     body decrypts (as a browser would, RFC 8291 section 3) back to the message
// Run: node tools/push_check.mjs
import { encrypt, send, vapidPublic, validSubscription, b64u, unb64u } from '../worker/push.js';

const te = new TextEncoder(), td = new TextDecoder();
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
let ok = true;
const check = (name, pass) => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}`); ok &&= pass; };

// 1. RFC 8291 Appendix A
{
  const asPub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const privateKey = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: b64u(asPub.slice(1, 33)), y: b64u(asPub.slice(33)) }, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const sub = { keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } };
  const out = await encrypt(sub, 'When I grow up, I want to be a watermelon', { privateKey, publicKey }, unb64u('DGv6ra1nlYgDCS1FRnbzlw'));
  check('RFC 8291 example', b64u(out) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
}

// 2. A send, end to end, with a throwaway VAPID key and a throwaway "phone"
{
  const v = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])).privateKey);
  const env = { VAPID_JWK: JSON.stringify({ kty: 'EC', crv: 'P-256', d: v.d, x: v.x, y: v.y }) };
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const sub = { endpoint: 'https://web.push.apple.com/QGuQyavXutnMH-test', keys: { p256dh: b64u(uaPublic), auth: b64u(auth) } };
  check('subscription accepted', validSubscription(sub));
  check('other hosts refused', !validSubscription({ ...sub, endpoint: 'https://example.com/x' }));

  let req;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { req = { url, ...init }; return new Response(null, { status: 201 }); };
  const msg = { title: 'Alta 9" overnight', body: 'Storm 14" · Base 60"' };
  const status = await send(env, sub, msg);
  globalThis.fetch = realFetch;
  check('push service answered 201', status === 201);

  // VAPID: "vapid t=<jwt>, k=<public key>"
  const [, jwt, k] = req.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/) || [];
  check('k is the public key', k === vapidPublic(env));
  const [h, p, s] = jwt.split('.');
  const pub = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  check('VAPID signature verifies', await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(s), te.encode(`${h}.${p}`)));
  const claims = JSON.parse(td.decode(unb64u(p)));
  check('aud is the push service', claims.aud === 'https://web.push.apple.com');
  check('exp within 24 h', claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  check('sub is https: or mailto:', /^(https:|mailto:)/.test(claims.sub));

  // Decrypt as the phone would
  const body = req.body, salt = body.slice(0, 16), idlen = body[20], asPublic = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const as = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: as }, ua.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  check('ends with the last-record delimiter', plain.at(-1) === 2);
  check('decrypts to the message', td.decode(plain.slice(0, -1)) === JSON.stringify(msg));
  check('headers', req.headers['Content-Encoding'] === 'aes128gcm' && +req.headers.TTL > 0);
}
process.exit(ok ? 0 : 1);
