import path from 'node:path';
import { config, defaultSettings } from './config.js';
import { JsonStore } from './store.js';
import { SeerrClient } from './seerr.js';
import { createMediaServers } from './mediaserver.js';
import { Mailer, createTransport } from './mailer.js';
import { runCheck } from './checker.js';
import { startWebServer } from './web.js';

if (!config.seerrApiKey) {
  console.error('SEERR_API_KEY is required (Seerr → Settings → General → API Key).');
  process.exit(1);
}

const settings = new JsonStore(path.join(config.dataDir, 'settings.json'), defaultSettings);
const state = new JsonStore(path.join(config.dataDir, 'state.json'), { users: {}, history: [] });
const seerr = new SeerrClient({ url: config.seerrUrl, apiKey: config.seerrApiKey });

let mainSettings = null;
async function getMainSettings() {
  try {
    mainSettings = await seerr.getMainSettings();
  } catch (err) {
    console.warn('[seerr] Could not read main settings:', err.message);
  }
  return mainSettings || {};
}

const mailer = new Mailer({
  getTransport: () => createTransport(config, seerr),
  getLanguage: () => settings.data.language,
  getAppTitle: async () => (mainSettings || (await getMainSettings())).applicationTitle || 'Seerr',
});

const status = { running: false, lastRun: null, lastSummary: null, lastError: null, nextRun: null };
let timer = null;

async function runNow() {
  if (status.running) return { alreadyRunning: true };
  status.running = true;
  const started = Date.now();
  try {
    const main = await getMainSettings();
    const base = config.seerrPublicUrl || (main.applicationUrl || '').replace(/\/+$/, '') || config.seerrUrl;
    const mediaServers = await createMediaServers(config, seerr);
    const summary = await runCheck({
      seerr,
      mediaServers,
      settings: settings.data,
      state,
      mailer,
      links: { item: (type, id) => `${base}/${type}/${id}` },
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
  seerr,
  status,
  mailer,
  runNow,
  onSettingsChanged: (before) => {
    // A run right after enabling records the baseline immediately.
    if (settings.data.enabled && !before.enabled) runNow();
    schedule();
  },
});

console.log(`[notifier] Seerr at ${config.seerrUrl}. Enabled: ${settings.data.enabled}.`);
if (settings.data.enabled) runNow().then(schedule);
