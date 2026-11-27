import path from 'node:path';

const env = process.env;

function trimSlash(url) {
  return url ? url.replace(/\/+$/, '') : url;
}

/** Connection settings. These come from environment variables only. */
export const config = {
  port: Number(env.PORT || 5056),
  dataDir: env.DATA_DIR || path.resolve('data'),
  adminPassword: env.ADMIN_PASSWORD || '',

  seerrUrl: trimSlash(env.SEERR_URL || 'http://localhost:5055'),
  seerrApiKey: env.SEERR_API_KEY || '',
  // Public address used for links in emails. Falls back to Seerr's "Application URL" setting.
  seerrPublicUrl: trimSlash(env.SEERR_PUBLIC_URL || ''),

  // Optional overrides. Jellyfin is read from Seerr's settings when these are empty.
  jellyfinUrl: trimSlash(env.JELLYFIN_URL || ''),
  jellyfinApiKey: env.JELLYFIN_API_KEY || '',
  // Plex needs a token; Seerr does not expose the admin's Plex token over its API.
  plexUrl: trimSlash(env.PLEX_URL || ''),
  plexToken: env.PLEX_TOKEN || '',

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

/** Defaults for the settings the admin can change in the web page. */
export const defaultSettings = {
  enabled: false,
  intervalMinutes: 30,
  language: 'en',
  notifyMovies: true,
  notifyEpisodes: true,
  disabledUsers: [],
};
