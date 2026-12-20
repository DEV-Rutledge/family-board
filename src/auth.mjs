// Passwords (scrypt), login throttling and first-run setup.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { InputError } from './rules.mjs';

const scrypt = promisify(crypto.scrypt);
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const p = String(password ?? '');
  if (p.length < 8) throw new InputError('Passwords need at least 8 characters.');
  if (p.length > 200) throw new InputError('That password is too long.');
  const salt = crypto.randomBytes(16);
  return `${salt.toString('base64url')}.${(await scrypt(p, salt, 32, OPTS)).toString('base64url')}`;
}
export async function checkPassword(password, stored) {
  if (!stored || typeof password !== 'string' || password.length > 200) return false;
  const [salt, hash] = stored.split('.').map((x) => Buffer.from(x, 'base64url'));
  return crypto.timingSafeEqual(await scrypt(password, salt, 32, OPTS), hash);
}
export function sameText(a, b) {
  const h = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

// At most `max` wrong tries per address in a window, then a pause. A try is
// counted before the password is checked, so parallel guesses can't slip through.
export function createThrottle({ max = 10, windowMs = 15 * 60000, now = Date.now } = {}) {
  const seen = new Map();
  return {
    take(ip) {
      const t = now();
      if (seen.size > 5000) for (const [k, v] of seen) if (v.until <= t) seen.delete(k);
      const e = seen.get(ip);
      if (!e || e.until <= t) { seen.set(ip, { n: 1, until: t + windowMs }); return true; }
      e.n += 1;
      return e.n <= max;
    },
    clear: (ip) => seen.delete(ip),
    giveBack: (ip) => { const e = seen.get(ip); if (e) e.n -= 1; },
  };
}
