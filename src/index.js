import path from 'node:path';
import { config, defaultSettings, resolveConnection } from './config.js';
import { JsonStore } from './store.js';
import { SeerrClient } from './seerr.js';
import { createMediaServers } from './mediaserver.js';
import { Mailer, createTransport } from './mailer.js';
import { runCheck } from './checker.js';
import { applyNewUsers } from './users.js';
import { startWebServer } from './web.js';
import { loadSecret, unsubscribeToken } from './auth.js';

const settings = new JsonStore(path.join(config.dataDir, 'settings.json'), defaultSettings);
const state = new JsonStore(path.join(config.dataDir, 'state.json'), { users: {}, history: [] });

const connection = () => resolveConnection(settings.data);
/** A fresh client each time, so connection changes on the settings page apply at once. */
const getSeerr = () => {
  const c = connection();
  return new SeerrClient({ url: c.seerrUrl, apiKey: c.seerrApiKey });
};

let mainSettings = null;
async function getMainSettings() {
  try {
    mainSettings = await getSeerr().getMainSettings();
  } catch (err) {
    console.warn('[seerr] Could not read main settings:', err.message);
  }
  return mainSettings || {};
}

const SEERR_PUBLIC_LOGO = 'https://raw.githubusercontent.com/seerr-team/seerr/refs/heads/develop/public/logo_full.svg';
const MEDIA_AVAILABLE = 8; // Seerr's Notification.MEDIA_AVAILABLE bit

/** Seerr's base address for links in emails. */
const seerrLinkBase = (main) =>
  config.seerrPublicUrl || (main.applicationUrl || '').replace(/\/+$/, '') || connection().seerrUrl;

/** Matches Seerr's own email header: same logo choice, title and link. */
async function getBrand() {
  const main = mainSettings || (await getMainSettings());
  let usePublicLogo = false;
  try {
    usePublicLogo = Boolean((await getSeerr().getEmailSettings()).options?.usePublicLogo);
  } catch {
    // keep the default
  }
  const appUrl = seerrLinkBase(main);
  const ownUrl = (main.applicationUrl || '').replace(/\/+$/, '');
  return {
    appTitle: main.applicationTitle || 'Seerr',
    appUrl,
    logoUrl: usePublicLogo ? SEERR_PUBLIC_LOGO : ownUrl ? `${ownUrl}/logo_full.svg` : null,
  };
}

/**
 * Whether Seerr emails this user when one of their requests becomes available:
 * Seerr's email agent is on and the user hasn't switched that email type off.
 */
let emailAgentOn = null;
async function seerrSendsAvailableEmail(user) {
  if (emailAgentOn === null) {
    const email = await getSeerr().getEmailSettings();
    emailAgentOn = Boolean(email.enabled && email.options?.smtpHost && email.options?.emailFrom);
  }
  if (!emailAgentOn) return false;
  const types = (await getSeerr().getUserNotificationSettings(user.id)).notificationTypes?.email;
  return types == null ? true : (types & MEDIA_AVAILABLE) !== 0;
}

const secret = loadSecret(config.dataDir);
const mailer = new Mailer({
  getTransport: () => createTransport(config, getSeerr()),
  getLanguage: () => settings.data.language,
  getAppTitle: async () => (mainSettings || (await getMainSettings())).applicationTitle || 'Seerr',
  getBrand,
  // No public address set means no unsubscribe link: a LAN-only link would not work from outside.
  getUnsubscribeUrl: (user) => {
    const base = connection().publicUrl;
    return base ? `${base}/unsubscribe/${unsubscribeToken(secret, user.id)}` : null;
  },
});

const status = { running: false, lastRun: null, lastSummary: null, lastError: null, nextRun: null };
let timer = null;

async function runNow() {
  if (status.running) return { alreadyRunning: true };
  if (!connection().seerrApiKey) {
    status.lastError = 'Seerr is not connected yet. Open Settings and add the Seerr API key.';
    return status;
  }
  status.running = true;
  const started = Date.now();
  try {
    const seerr = getSeerr();
    const main = await getMainSettings();
    const base = seerrLinkBase(main);
    const mediaServers = await createMediaServers(connection(), seerr);
    emailAgentOn = null; // re-read Seerr's email settings every run
    const summary = await runCheck({
      seerr,
      mediaServers,
      settings: settings.data,
      state,
      mailer,
      links: { item: (type, id) => `${base}/${type}/${id}` },
      onUsers: (users) => applyNewUsers(settings, users),
      seerrSendsAvailableEmail,
    });
    state.save();
    status.lastSummary = { ...summary, seconds: Math.round((Date.now() - started) / 1000) };
    status.lastError = null;
    console.log(
      `[check] ${summary.users} users, ${summary.items} items, ${summary.emails} emails, ${summary.errors.length} errors`
    );
  } catch (err) {
    status.lastError = err.message;
    console.error('[check] Failed:', err.message);
  } finally {
    status.running = false;
    status.lastRun = new Date().toISOString();
  }
  return status;
}

function schedule() {
  clearTimeout(timer);
  status.nextRun = null;
  if (!settings.data.enabled) return;
  const ms = Math.max(5, Number(settings.data.intervalMinutes) || 30) * 60_000;
  status.nextRun = new Date(Date.now() + ms).toISOString();
  timer = setTimeout(async () => {
    await runNow();
    schedule();
  }, ms);
}

startWebServer({
  config,
  settings,
  state,
  getSeerr,
  connection,
  status,
  mailer,
  runNow,
  onSettingsChanged: (before) => {
    mainSettings = null; // the Seerr connection may have changed
    // A run right after enabling records the baseline immediately.
    if (settings.data.enabled && !before.enabled) runNow();
    schedule();
  },
});

const c = connection();
console.log(`[notifier] Seerr at ${c.seerrUrl}${c.seerrApiKey ? '' : ' (no API key yet: open the settings page)'}. Enabled: ${settings.data.enabled}.`);
if (settings.data.enabled) runNow().then(schedule);
