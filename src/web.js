import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { CONNECTION_FIELDS, SECRET_FIELDS, publicSettings, trimSlash } from './config.js';
import { SeerrClient } from './seerr.js';
import { createMediaServers } from './mediaserver.js';
import { applyNewUsers } from './users.js';

const page = fs.readFileSync(new URL('../public/index.html', import.meta.url));

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

function authorized(req, password) {
  if (!password) return true;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  const given = Buffer.from(header.slice(6), 'base64').toString().split(':').slice(1).join(':');
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(password).digest();
  return crypto.timingSafeEqual(a, b);
}

function checkUrl(value, label) {
  const url = trimSlash(value);
  if (url && !/^https?:\/\/[^\s/]+/i.test(url)) throw new Error(`${label} must start with http:// or https://`);
  return url;
}

const URL_LABELS = { seerrUrl: 'Seerr URL', jellyfinUrl: 'Jellyfin URL', plexUrl: 'Plex URL' };

/** Validates the settings the page is allowed to change. */
function cleanSettings(body) {
  const out = {};
  for (const k of ['enabled', 'notifyMovies', 'notifyEpisodes', 'autoAddNewUsers']) {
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
  const seerr = new SeerrClient({ url: conn.seerrUrl, apiKey: conn.seerrApiKey });

  if (body.kind === 'seerr') {
    if (!conn.seerrApiKey) throw new Error('Enter the Seerr API key');
    const main = await seerr.getMainSettings().catch((err) => {
      throw new Error(/ 403 | 401 /.test(err.message) ? 'Seerr rejected the API key' : `Could not reach Seerr: ${err.message}`);
    });
    return `Connected to ${main.applicationTitle || 'Seerr'}`;
  }

  const servers = await createMediaServers(conn, seerr);
  if (body.kind === 'jellyfin') {
    if (!servers.jellyfin) throw new Error('No Jellyfin details: enter them, or set up Jellyfin in Seerr');
    return `Connected to ${await servers.jellyfin.ping()}`;
  }
  if (body.kind === 'plex') {
    if (!conn.plexToken) throw new Error('Enter the Plex token');
    if (!servers.plex) throw new Error('No Plex URL: enter it, or set up Plex in Seerr');
    return `Connected to ${await servers.plex.ping()}`;
  }
  throw new Error('Unknown connection');
}

export function startWebServer({ config, settings, state, getSeerr, connection, status, mailer, runNow, onSettingsChanged }) {
  if (!config.adminPassword) {
    console.warn('[web] ADMIN_PASSWORD is not set: the settings page is open to anyone who can reach it.');
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });

      if (!authorized(req, config.adminPassword)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Watchlist Notifier"' });
        return res.end();
      }

      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, page, 'text/html; charset=utf-8');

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
            email: u.email || '',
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
