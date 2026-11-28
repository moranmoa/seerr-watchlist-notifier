import http from 'node:http';
import fs from 'node:fs';
import { CONNECTION_FIELDS, SECRET_FIELDS, publicSettings, resolveConnection, trimSlash } from './config.js';
import { clearCookie, loadSecret, readSession, readUnsubscribeToken, samePassword, seerrLogin, sessionCookie } from './auth.js';
import { renderUnsubscribePage } from './unsubscribe.js';
import { SeerrClient } from './seerr.js';
import { createMediaServers } from './mediaserver.js';
import { applyNewUsers, isEmail } from './users.js';

const page = fs.readFileSync(new URL('../public/index.html', import.meta.url));
const icon = fs.readFileSync(new URL('../public/favicon.svg', import.meta.url));

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error('Body too large');
  }
  return raw;
}

async function readJson(req) {
  const raw = await readBody(req);
  return raw ? JSON.parse(raw) : {};
}

const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function checkUrl(value, label) {
  const url = trimSlash(value);
  if (url && !/^https?:\/\/[^\s/]+/i.test(url)) throw new Error(`${label} must start with http:// or https://`);
  return url;
}

const URL_LABELS = { seerrUrl: 'Seerr URL', jellyfinUrl: 'Jellyfin URL', plexUrl: 'Plex URL', publicUrl: 'Public address' };

/** Validates the settings the page is allowed to change. */
function cleanSettings(body) {
  const out = {};
  for (const k of ['enabled', 'notifyMovies', 'notifyEpisodes', 'autoAddNewUsers', 'skipSeerrDuplicates']) {
    if (k in body) out[k] = Boolean(body[k]);
  }
  if ('intervalMinutes' in body) {
    const n = Math.round(Number(body.intervalMinutes));
    if (!(n >= 5 && n <= 1440)) throw new Error('Interval must be between 5 and 1440 minutes');
    out.intervalMinutes = n;
  }
  if ('language' in body) {
    if (!['en', 'he'].includes(body.language)) throw new Error('Language must be en or he');
    out.language = body.language;
  }
  if ('disabledUsers' in body) {
    if (!Array.isArray(body.disabledUsers)) throw new Error('disabledUsers must be a list');
    out.disabledUsers = body.disabledUsers.map(Number).filter(Number.isInteger);
  }
  for (const f of CONNECTION_FIELDS) {
    if (!(f in body)) continue;
    if (SECRET_FIELDS.includes(f)) {
      // An empty secret means "keep the saved one"; null clears it.
      if (body[f] === null) out[f] = '';
      else if (String(body[f]).trim()) out[f] = String(body[f]).trim();
    } else {
      out[f] = checkUrl(body[f], URL_LABELS[f]);
    }
  }
  return out;
}

/** Tests a connection with the values typed on the page, falling back to the saved ones. */
async function testConnection(body, connection) {
  const conn = { ...connection() };
  for (const f of CONNECTION_FIELDS) {
    if (body[f] && String(body[f]).trim()) {
      conn[f] = SECRET_FIELDS.includes(f) ? String(body[f]).trim() : checkUrl(body[f], URL_LABELS[f]);
    }
  }
  if (!conn.seerrApiKey) throw new Error('Enter the Seerr API key');
  const seerr = new SeerrClient({ url: conn.seerrUrl, apiKey: conn.seerrApiKey });
  const main = await seerr.getMainSettings().catch((err) => {
    throw new Error(/ 403 | 401 /.test(err.message) ? 'Seerr rejected the API key' : `Could not reach Seerr: ${err.message}`);
  });

  if (body.kind === 'seerr') return `Connected to ${main.applicationTitle || 'Seerr'}`;

  const servers = await createMediaServers(conn, seerr);
  const fromSeerr = (f) => (conn[f] ? '' : ' (address from Seerr)');
  if (body.kind === 'jellyfin') {
    if (!servers.jellyfin) throw new Error('No Jellyfin found: enter its address and API key, or set up Jellyfin in Seerr');
    return `Connected to ${await servers.jellyfin.ping()}${fromSeerr('jellyfinUrl')} · episode tracking on`;
  }
  if (body.kind === 'plex') {
    if (!conn.plexToken) throw new Error('Enter the Plex token');
    if (!servers.plex) throw new Error('No Plex address: enter it, or set up Plex in Seerr');
    return `Connected to ${await servers.plex.ping()}${fromSeerr('plexUrl')} · episode tracking on`;
  }
  throw new Error('Unknown connection');
}

export function startWebServer({ config, settings, state, getSeerr, connection, status, mailer, runNow, onSettingsChanged }) {
  const secret = loadSecret(config.dataDir);
  // Seerr's address must be known before anyone can sign in with a Seerr account.
  const hasSeerrUrl = () => Boolean(settings.data.seerrUrl || config.seerrUrl);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, page, 'text/html; charset=utf-8');
      if (req.method === 'GET' && (url.pathname === '/favicon.svg' || url.pathname === '/favicon.ico')) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
        return res.end(icon);
      }

      // Public unsubscribe page (the only part meant to be exposed through a reverse proxy).
      // GET only shows a button, because mail scanners open links in emails on their own.
      // POST changes the setting; a POST without a form action is the RFC 8058 one-click unsubscribe.
      const unsub = /^\/unsubscribe\/([^/]+)$/.exec(url.pathname);
      if (unsub && (req.method === 'GET' || req.method === 'POST')) {
        const lang = settings.data.language;
        const appTitle = await mailer.getAppTitle().catch(() => 'Seerr');
        const userId = readUnsubscribeToken(secret, unsub[1]);
        const html = (code, state, name) =>
          send(res, code, renderUnsubscribePage({ state, lang, name, appTitle }), 'text/html; charset=utf-8');
        if (userId == null) return html(404, 'invalid');

        const user = await getSeerr().get(`/user/${userId}`).catch(() => null);
        const name = user?.displayName || user?.username || '';
        const off = settings.data.disabledUsers.includes(userId);
        if (req.method === 'GET') return html(200, off ? 'done' : 'ask', name);

        const action = new URLSearchParams(await readBody(req)).get('action');
        if (action === 'resubscribe') {
          settings.update({ disabledUsers: settings.data.disabledUsers.filter((id) => id !== userId) });
          console.log(`[unsubscribe] User ${userId} turned emails back on`);
          return html(200, 'back', name);
        }
        if (!off) settings.update({ disabledUsers: [...settings.data.disabledUsers, userId] });
        console.log(`[unsubscribe] User ${userId} unsubscribed`);
        return html(200, 'done', name);
      }

      if (req.method === 'GET' && url.pathname === '/api/login-info') {
        return send(res, 200, { needsSeerrUrl: !hasSeerrUrl(), seerrUrl: resolveConnection(settings.data).seerrUrl });
      }

      if (req.method === 'POST' && url.pathname === '/api/login') {
        const body = await readJson(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (!username || !password) throw new Error('Enter your Seerr username and password');

        let user;
        if (config.adminPassword && samePassword(password, config.adminPassword)) {
          // Fallback login from the ADMIN_PASSWORD env var, for when Seerr can't be used.
          user = { id: 0, name: username };
        } else {
          const seerrUrl = hasSeerrUrl() ? resolveConnection(settings.data).seerrUrl : checkUrl(body.seerrUrl, 'Seerr address');
          if (!seerrUrl) throw new Error('Enter the Seerr address');
          try {
            const result = await seerrLogin(seerrUrl, username, password);
            user = result.user;
            const patch = {};
            if (!hasSeerrUrl()) patch.seerrUrl = seerrUrl;
            if (result.apiKey && result.apiKey !== settings.data.seerrApiKey) patch.seerrApiKey = result.apiKey;
            if (Object.keys(patch).length) {
              const before = { ...settings.data };
              settings.update(patch);
              onSettingsChanged(before);
            }
          } catch (err) {
            await pause(800); // slows down password guessing
            throw err;
          }
        }
        res.setHeader('Set-Cookie', sessionCookie(secret, user, isHttps(req)));
        console.log(`[web] ${user.name} signed in`);
        return send(res, 200, { user });
      }

      if (req.method === 'POST' && url.pathname === '/api/logout') {
        res.setHeader('Set-Cookie', clearCookie);
        return send(res, 200, { ok: true });
      }

      const session = readSession(secret, req);
      if (!session) return send(res, 401, { error: 'Please sign in' });

      if (req.method === 'GET' && url.pathname === '/api/me') return send(res, 200, { user: session });

      if (req.method === 'GET' && url.pathname === '/api/status') {
        return send(res, 200, { settings: publicSettings(settings.data), status, history: state.data.history || [] });
      }

      if (req.method === 'GET' && url.pathname === '/api/users') {
        if (!connection().seerrApiKey) return send(res, 200, []);
        const users = await getSeerr().getUsers();
        applyNewUsers(settings, users);
        return send(
          res,
          200,
          users.map((u) => ({
            id: u.id,
            name: u.displayName || u.username || u.email,
            email: isEmail(u.email) ? u.email : '',
            enabled: !settings.data.disabledUsers.includes(u.id),
          }))
        );
      }

      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const before = { ...settings.data };
        settings.update(cleanSettings(await readJson(req)));
        onSettingsChanged(before);
        return send(res, 200, publicSettings(settings.data));
      }

      if (req.method === 'POST' && url.pathname === '/api/test-connection') {
        return send(res, 200, { message: await testConnection(await readJson(req), connection) });
      }

      if (req.method === 'POST' && url.pathname === '/api/run') {
        runNow();
        return send(res, 202, { started: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/test-email') {
        const { to } = await readJson(req);
        if (!/^[^\s@]+@[^\s@]+$/.test(to || '')) throw new Error('Enter a valid email address');
        await mailer.sendTest(to);
        return send(res, 200, { sent: true });
      }

      send(res, 404, { error: 'Not found' });
    } catch (err) {
      send(res, 400, { error: err.message });
    }
  });

  server.listen(config.port, () => console.log(`[web] Settings page on port ${config.port}`));
  return server;
}
