import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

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

/** Validates the settings the page is allowed to change. */
function cleanSettings(body) {
  const out = {};
  if ('enabled' in body) out.enabled = Boolean(body.enabled);
  if ('notifyMovies' in body) out.notifyMovies = Boolean(body.notifyMovies);
  if ('notifyEpisodes' in body) out.notifyEpisodes = Boolean(body.notifyEpisodes);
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
  return out;
}

export function startWebServer({ config, settings, state, seerr, status, mailer, runNow, onSettingsChanged }) {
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
        return send(res, 200, { settings: settings.data, status, history: state.data.history || [] });
      }

      if (req.method === 'GET' && url.pathname === '/api/users') {
        const users = await seerr.getUsers();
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
        return send(res, 200, settings.data);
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
