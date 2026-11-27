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

/**
 * Unsubscribe links: the user id plus a signature, so a link works without
 * signing in but can't be guessed or changed to another user's id.
 */
export function unsubscribeToken(secret, userId) {
  return `${userId}-${sign(secret, `unsubscribe:${userId}`).slice(0, 22)}`;
}

export function readUnsubscribeToken(secret, token) {
  const m = /^(\d+)-([A-Za-z0-9_-]{22})$/.exec(String(token || ''));
  if (!m) return null;
  const expected = sign(secret, `unsubscribe:${m[1]}`).slice(0, 22);
  return crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(expected)) ? Number(m[1]) : null;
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
  const jar = new Map(); // cookies from every response, in case a proxy adds its own
  let me = null;
  let method = '';
  for (const [m, body] of attempts) {
    let res;
    try {
      res = await fetchImpl(`${seerrUrl}/api/v1/auth/${m}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new Error(`Could not reach Seerr at ${seerrUrl} (${err.cause?.code || err.message})`);
    }
    const setCookie = res.headers.getSetCookie?.() || [res.headers.get('set-cookie')].filter(Boolean);
    for (const c of setCookie) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
    }
    if (!res.ok) continue;
    // A 200 means Seerr accepted the password. Its answer is the signed-in user,
    // including permissions, so the session cookie isn't needed to check them.
    me = await res.json().catch(() => ({}));
    method = m;
    break;
  }
  if (!me) throw new Error('Wrong username or password');

  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  console.log(`[auth] Seerr accepted the ${method} sign-in; cookies received: ${[...jar.keys()].join(', ') || 'none'}`);

  const get = async (p) => {
    const res = await fetchImpl(`${seerrUrl}/api/v1${p}`, { headers: { Cookie: cookie, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Seerr ${p} answered ${res.status}`);
    return res.json();
  };

  if (me.permissions == null) {
    try {
      me = await get('/auth/me');
    } catch (err) {
      throw new Error(`Seerr accepted the password but did not say if this is an admin (${err.message})`);
    }
  }
  const perms = Number(me.permissions) || 0;
  if (!(perms & PERMISSION_ADMIN) && !(perms & PERMISSION_MANAGE_SETTINGS)) {
    throw new Error('This Seerr account is not an admin');
  }
  let apiKey = '';
  try {
    apiKey = (await get('/settings/main')).apiKey || '';
  } catch (err) {
    // Not fatal: the key can still be entered on the settings page.
    console.warn(`[auth] Could not read the Seerr API key with this sign-in: ${err.message}`);
  }
  return { user: { id: me.id, name: me.displayName || me.username || me.email || username }, apiKey };
}
