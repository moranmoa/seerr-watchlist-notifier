import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PERMISSION_ADMIN = 2;
const PERMISSION_MANAGE_SETTINGS = 4;
const SESSION_DAYS = 7;
const COOKIE = 'wn_session';

/** A random signing secret kept in the data folder, so sessions survive restarts. */
export function loadSecret(dataDir) {
  const file = path.join(dataDir, 'session-secret');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const secret = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}

const sign = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

export function sessionCookie(secret, user, secure) {
  const payload = Buffer.from(
    JSON.stringify({ name: user.name, id: user.id, exp: Date.now() + SESSION_DAYS * 86_400_000 })
  ).toString('base64url');
  const value = `${payload}.${sign(secret, payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** Returns the signed-in user from the request cookie, or null. */
export function readSession(secret, req) {
  const match = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return null;
  const [payload, sig] = match[1].split('.');
  if (!payload || !sig) return null;
  const expected = sign(secret, payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

export function samePassword(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Signs in to Seerr with a username/email and password, the same way Seerr's
 * own login page does (local account first, then Jellyfin). Only admins, or
 * users allowed to manage settings, are let in. Also returns Seerr's API key,
 * which an admin session can read, so it does not have to be copied by hand.
 */
export async function seerrLogin(seerrUrl, username, password, fetchImpl = fetch) {
  const attempts = [
    ['local', { email: username, password }],
    ['jellyfin', { username, password }],
  ];
  let cookie = null;
  let reachable = false;
  for (const [method, body] of attempts) {
    let res;
    try {
      res = await fetchImpl(`${seerrUrl}/api/v1/auth/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new Error(`Could not reach Seerr at ${seerrUrl} (${err.cause?.code || err.message})`);
    }
    reachable = true;
    if (!res.ok) continue;
    const setCookie = res.headers.getSetCookie?.() || [res.headers.get('set-cookie')].filter(Boolean);
    cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    if (cookie) break;
  }
  if (!reachable || !cookie) throw new Error('Wrong username or password');

  const get = async (p) => {
    const res = await fetchImpl(`${seerrUrl}/api/v1${p}`, { headers: { Cookie: cookie, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Seerr ${p} answered ${res.status}`);
    return res.json();
  };

  const me = await get('/auth/me');
  const perms = Number(me.permissions) || 0;
  if (!(perms & PERMISSION_ADMIN) && !(perms & PERMISSION_MANAGE_SETTINGS)) {
    throw new Error('This Seerr account is not an admin');
  }
  let apiKey = '';
  try {
    apiKey = (await get('/settings/main')).apiKey || '';
  } catch {
    // Not fatal: the key can still be entered on the settings page.
  }
  return { user: { id: me.id, name: me.displayName || me.username || me.email || username }, apiKey };
}
