// @ts-check
import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { badCsrf, unauthorized } from './http.js';

const pbkdf2Async = promisify(pbkdf2);

// ---------------- Passwords: the same format as ASP.NET Core Identity's PasswordHasher ----------------
// Hashes created by the .NET app (and copied by the migration tool) keep working, and new ones are identical.
// V3 layout (base64): 0x01 | PRF (uint32 BE: 0 SHA1, 1 SHA256, 2 SHA512) | iterations (uint32 BE) | salt length (uint32 BE) | salt | subkey

const PRF = ['sha1', 'sha256', 'sha512'];
const CURRENT = { prf: 2, iterations: 100_000, saltLength: 16, keyLength: 32 };

export async function hashPassword(/** @type {string} */ password) {
  const salt = randomBytes(CURRENT.saltLength);
  const subkey = await pbkdf2Async(password, salt, CURRENT.iterations, CURRENT.keyLength, PRF[CURRENT.prf]);
  const header = Buffer.alloc(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(CURRENT.prf, 1);
  header.writeUInt32BE(CURRENT.iterations, 5);
  header.writeUInt32BE(salt.length, 9);
  return Buffer.concat([header, salt, subkey]).toString('base64');
}

/** @returns {Promise<'failed' | 'ok' | 'rehash'>} "rehash" = correct, but stored with older settings. */
export async function verifyPassword(/** @type {string} */ stored, /** @type {string} */ password) {
  let bytes;
  try {
    bytes = Buffer.from(stored, 'base64');
  } catch {
    return 'failed';
  }
  if (bytes.length === 0) return 'failed';

  if (bytes[0] === 0x00 && bytes.length === 49) {
    // V2 (ASP.NET Identity 2): PBKDF2-HMAC-SHA1, 1000 iterations, 16-byte salt, 32-byte key.
    const key = await pbkdf2Async(password, bytes.subarray(1, 17), 1000, 32, 'sha1');
    return timingSafeEqual(key, bytes.subarray(17)) ? 'rehash' : 'failed';
  }
  if (bytes[0] !== 0x01 || bytes.length < 13) return 'failed';
  const prf = bytes.readUInt32BE(1);
  const iterations = bytes.readUInt32BE(5);
  const saltLength = bytes.readUInt32BE(9);
  if (!PRF[prf] || saltLength < 16 || bytes.length < 13 + saltLength + 16) return 'failed';
  const salt = bytes.subarray(13, 13 + saltLength);
  const expected = bytes.subarray(13 + saltLength);
  const key = await pbkdf2Async(password, salt, iterations, expected.length, PRF[prf]);
  if (!timingSafeEqual(key, expected)) return 'failed';
  return prf !== CURRENT.prf || iterations < CURRENT.iterations ? 'rehash' : 'ok';
}

// ---------------- Login cookie (same rules as the .NET cookie: HttpOnly, SameSite=Lax, 8-hour sliding) ----------------

export const AUTH_COOKIE = 'PartyPlot.Auth';
export const XSRF_COOKIE = 'XSRF-TOKEN';
const SESSION_MS = 8 * 3_600_000;

/** @typedef {{ id: number, fullName: string, email: string, username: string }} SessionUser */

const b64url = (/** @type {Buffer | string} */ v) => Buffer.from(v).toString('base64url');
const sign = (/** @type {Buffer} */ key, /** @type {string} */ text) => createHmac('sha256', key).update(text).digest('base64url');
const sameText = (/** @type {string} */ a, /** @type {string} */ b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Writes the login cookie. "Remember me" makes it survive closing the browser; either way the session
 * ends after 8 hours without activity.
 * @param {import('./http.js').Response} res @param {import('./http.js').Request} req @param {Buffer} key
 * @param {SessionUser} user @param {boolean} persistent
 */
export function writeSession(res, req, key, user, persistent) {
  const expires = Date.now() + SESSION_MS;
  const payload = b64url(JSON.stringify({ ...user, exp: expires, p: persistent ? 1 : 0 }));
  res.cookie(AUTH_COOKIE, `${payload}.${sign(key, 'auth|' + payload)}`, {
    httpOnly: true, sameSite: 'Lax', secure: req.isHttps, expires: persistent ? new Date(expires) : null,
  });
}

export function clearSession(/** @type {import('./http.js').Response} */ res, /** @type {import('./http.js').Request} */ req) {
  res.cookie(AUTH_COOKIE, '', { httpOnly: true, sameSite: 'Lax', secure: req.isHttps, expires: new Date(0) });
}

/**
 * The logged-in admin, or null. Renews the cookie when more than half of the 8 hours have passed (sliding expiry).
 * @param {import('./http.js').Request} req @param {import('./http.js').Response} res @param {Buffer} key
 * @returns {SessionUser | null}
 */
export function readSession(req, res, key) {
  const value = req.cookies[AUTH_COOKIE];
  if (!value) return null;
  const [payload, signature] = value.split('.');
  if (!payload || !signature || !sameText(signature, sign(key, 'auth|' + payload))) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof data.exp !== 'number' || data.exp <= Date.now()) return null;
  const user = { id: data.id, fullName: data.fullName, email: data.email, username: data.username };
  if (data.exp - Date.now() < SESSION_MS / 2) writeSession(res, req, key, user, data.p === 1);
  return user;
}

export function requireSession(/** @type {SessionUser | null} */ user) {
  if (!user) throw unauthorized();
  return user;
}

// ---------------- CSRF: token in a readable cookie, sent back by the React app in X-XSRF-TOKEN ----------------
// The token is tied to the logged-in admin (or to "anonymous" before login) and signed, so another site
// can neither read nor forge it. Same flow as before: GET /api/auth/me issues a fresh token.

export function issueXsrf(/** @type {import('./http.js').Response} */ res, /** @type {import('./http.js').Request} */ req, /** @type {Buffer} */ key, /** @type {SessionUser | null} */ user) {
  const nonce = randomBytes(18).toString('base64url');
  res.cookie(XSRF_COOKIE, `${nonce}.${sign(key, `xsrf|${nonce}|${user?.id ?? 'anon'}`)}`, {
    httpOnly: false, sameSite: 'Strict', secure: req.isHttps,
  });
}

/** For every POST/PUT/DELETE: the header must hold a valid token for the current admin (or anonymous). */
export function checkXsrf(/** @type {import('./http.js').Request} */ req, /** @type {Buffer} */ key, /** @type {SessionUser | null} */ user) {
  const token = req.header('x-xsrf-token') ?? '';
  const [nonce, signature] = token.split('.');
  if (!nonce || !signature || !sameText(signature, sign(key, `xsrf|${nonce}|${user?.id ?? 'anon'}`))) throw badCsrf();
}

export const userDto = (/** @type {SessionUser} */ u) => ({ id: u.id, fullName: u.fullName, email: u.email, username: u.username, roles: ['Admin'] });
