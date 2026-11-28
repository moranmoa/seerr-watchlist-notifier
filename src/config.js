import path from 'node:path';

const env = process.env;

export function trimSlash(url) {
  return url ? String(url).trim().replace(/\/+$/, '') : '';
}

/** Process settings from environment variables. Connection values here are only defaults. */
export const config = {
  port: Number(env.PORT || 5056),
  dataDir: env.DATA_DIR || path.resolve('data'),
  adminPassword: env.ADMIN_PASSWORD || '',

  seerrUrl: trimSlash(env.SEERR_URL || ''),
  seerrApiKey: env.SEERR_API_KEY || '',
  // Public address used for links in emails. Falls back to Seerr's "Application URL" setting.
  seerrPublicUrl: trimSlash(env.SEERR_PUBLIC_URL || ''),
  jellyfinUrl: trimSlash(env.JELLYFIN_URL || ''),
  jellyfinApiKey: env.JELLYFIN_API_KEY || '',
  plexUrl: trimSlash(env.PLEX_URL || ''),
  plexToken: env.PLEX_TOKEN || '',
  // This service's address as seen from the internet, used for unsubscribe links.
  publicUrl: trimSlash(env.NOTIFIER_PUBLIC_URL || ''),

  // Optional SMTP override. When SMTP_HOST is empty, Seerr's email settings are used.
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || '',
  },
};

/**
 * Connection fields the settings page can change. Values saved there win over env vars.
 * Empty Jellyfin/Plex addresses are read from Seerr's own settings.
 */
export const CONNECTION_FIELDS = ['seerrUrl', 'seerrApiKey', 'jellyfinUrl', 'jellyfinApiKey', 'plexUrl', 'plexToken', 'publicUrl'];
export const SECRET_FIELDS = ['seerrApiKey', 'jellyfinApiKey', 'plexToken'];

/** Defaults for the settings the admin can change in the web page. */
export const defaultSettings = {
  enabled: false,
  intervalMinutes: 30,
  language: 'en',
  notifyMovies: true,
  notifyEpisodes: true,
  skipSeerrDuplicates: true, // don't email what Seerr already emails the requester about
  autoAddNewUsers: true,
  disabledUsers: [],
  knownUsers: null, // ids seen so far; null until the first user list is read
  seerrUrl: '',
  seerrApiKey: '',
  jellyfinUrl: '',
  jellyfinApiKey: '',
  plexUrl: '',
  plexToken: '',
  publicUrl: '',
};

/** The connection values in effect: the settings page first, then env vars. */
export function resolveConnection(settings) {
  const out = {};
  for (const f of CONNECTION_FIELDS) out[f] = settings[f] || config[f] || '';
  out.seerrUrl ||= 'http://localhost:5055';
  return out;
}

/**
 * Settings safe to send to the browser: secrets are replaced by flags, and
 * env-var defaults are reported so the page can show where a value comes from.
 */
export function publicSettings(settings) {
  const s = { ...settings };
  const conn = {};
  for (const f of CONNECTION_FIELDS) {
    const secret = SECRET_FIELDS.includes(f);
    conn[f] = {
      value: secret ? '' : settings[f] || '',
      set: Boolean(settings[f]),
      fromEnv: !settings[f] && Boolean(config[f]),
      envValue: secret ? '' : config[f] || '',
    };
    delete s[f];
  }
  s.connection = conn;
  s.configured = Boolean(resolveConnection(settings).seerrApiKey);
  delete s.knownUsers;
  return s;
}
