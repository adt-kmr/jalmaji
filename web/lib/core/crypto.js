// Every cryptographic primitive the app uses, on node:crypto only.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export function safeEqual(a, b) { const x = Buffer.from(sha256(String(a))), y = Buffer.from(sha256(String(b))); return timingSafeEqual(x, y); }
export const hmacHex = (secret, data) => createHmac('sha256', secret).update(data).digest('hex');

// scrypt N=2^16 r=8 p=2 (an OWASP-listed setting): 64 MB per hash, so at most two run at a time and the queue is bounded.
const P = { N: 65536, r: 8, p: 2, len: 32 };
let active = 0; const waiting = [];
async function bounded(fn) {
  if (active >= 2) { if (waiting.length >= 50) throw Object.assign(new Error('Busy, try again'), { status: 503, code: 'SERVICE_UNAVAILABLE' }); await new Promise((r) => waiting.push(r)); } else active++;
  try { return await fn(); } finally { const n = waiting.shift(); if (n) n(); else active--; }
}
const kdf = (pw, salt, { N, r, p, len }) => new Promise((res, rej) => scrypt(pw.normalize('NFKC'), salt, len, { N, r, p, maxmem: 256 * N * r }, (e, k) => (e ? rej(e) : res(k))));
export async function hashPassword(pw) {
  const salt = randomBytes(16), k = await bounded(() => kdf(pw, salt, P));
  return `scrypt$${P.N}$${P.r}$${P.p}$${salt.toString('base64')}$${k.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  // no such user: hash anyway, so the answer takes as long as a wrong password
  const [, N, r, p, salt, key] = (stored || `scrypt$${P.N}$${P.r}$${P.p}$${'A'.repeat(22)}==$${'A'.repeat(43)}=`).split('$');
  const want = Buffer.from(key, 'base64'), got = await bounded(() => kdf(pw, Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p, len: want.length }));
  return timingSafeEqual(want, got) && !!stored;
}

/** AES-256-GCM for secrets that must be read back (MFA seeds, webhook signing secrets). */
export function createBox(appSecret) {
  const key = Buffer.from(hkdfSync('sha256', appSecret, 'aquora', 'secret-box-v1', 32));
  return {
    seal(text) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), b = Buffer.concat([c.update(text, 'utf8'), c.final()]); return `v1.${Buffer.concat([iv, c.getAuthTag(), b]).toString('base64url')}`; },
    open(s) { const b = Buffer.from(s.slice(3), 'base64url'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); },
  };
}

// TOTP (RFC 6238, SHA-1, 6 digits, 30 s), as every authenticator app expects
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; }
export function unbase32(s) { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2))); }
export const newTotpSecret = () => base32(randomBytes(20));
export function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', unbase32(secret)).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Returns the matched time step (so the caller can refuse a replay) or null. */
export function checkTotp(secret, code, now = Date.now()) {
  const s = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) if (safeEqual(totp(secret, s + d), code)) return s + d;
  return null;
}
