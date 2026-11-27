/**
 * The public unsubscribe page. It is the only part of the service meant to be
 * reachable from the internet, so it is fully self-contained.
 */
const TEXT = {
  en: {
    dir: 'ltr',
    askTitle: 'Stop watchlist emails?',
    ask: (name, app) => `${name ? `${name}, you` : 'You'} get an email when titles on your ${app} watchlist become available.`,
    askBtn: 'Unsubscribe',
    doneTitle: "You're unsubscribed",
    done: 'You will not get watchlist emails anymore.',
    backBtn: 'Turn emails back on',
    backTitle: 'Emails are back on',
    back: "You'll get an email again when titles on your watchlist become available.",
    stopBtn: 'Unsubscribe again',
    invalidTitle: 'This link is not valid',
    invalid: 'It may be incomplete. Try the link from your latest email.',
  },
  he: {
    dir: 'rtl',
    askTitle: 'להפסיק את מיילי רשימת הצפייה?',
    ask: (name, app) => `${name ? `${name}, ` : ''}כרגע נשלח אליך מייל כשכותרים מרשימת הצפייה שלך ב-${app} נהיים זמינים.`,
    askBtn: 'הפסק את המיילים',
    doneTitle: 'המיילים הופסקו',
    done: 'לא יישלחו אליך יותר מיילים על רשימת הצפייה.',
    backBtn: 'החזר את המיילים',
    backTitle: 'המיילים חזרו',
    back: 'שוב יישלח אליך מייל כשכותרים מרשימת הצפייה שלך יהיו זמינים.',
    stopBtn: 'הפסק שוב',
    invalidTitle: 'הקישור לא תקין',
    invalid: 'ייתכן שהוא חלקי. נסה את הקישור מהמייל האחרון שקיבלת.',
  },
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** state: 'ask' (subscribed), 'done' (just unsubscribed or already off), 'back' (re-subscribed), 'invalid'. */
export function renderUnsubscribePage({ state, lang, name, appTitle }) {
  const t = TEXT[lang] || TEXT.en;
  const app = appTitle || 'Seerr';
  const parts = {
    ask: [t.askTitle, t.ask(name, app), 'unsubscribe', t.askBtn, true],
    done: [t.doneTitle, t.done, 'resubscribe', t.backBtn, false],
    back: [t.backTitle, t.back, 'unsubscribe', t.stopBtn, false],
    invalid: [t.invalidTitle, t.invalid, null, null, false],
  }[state];
  const [title, body, action, button, primary] = parts;
  const icon = state === 'done' ? '🔕' : state === 'invalid' ? '⚠️' : '🔔';
  const form = action
    ? `<form method="post"><input type="hidden" name="action" value="${action}"><button class="${primary ? 'primary' : ''}">${esc(button)}</button></form>`
    : '';
  return `<!doctype html>
<html lang="${lang === 'he' ? 'he' : 'en'}" dir="${t.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:16px; box-sizing:border-box;
    background:radial-gradient(900px 500px at 50% -10%, #2b2258 0%, transparent 65%), #0f1420; color:#e6e9f2;
    font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
  main { width:min(420px,100%); background:#171e2e; border:1px solid #2a3550; border-radius:18px; padding:32px 24px; text-align:center; }
  .icon { font-size:40px; }
  h1 { font-size:21px; margin:10px 0 8px; }
  p { color:#8e98b3; margin:0 0 22px; }
  button { font:inherit; width:100%; padding:11px; border-radius:10px; cursor:pointer; border:1px solid #2a3550; background:#1d2638; color:#e6e9f2; }
  button.primary { background:#7c6cf6; border-color:#7c6cf6; color:#fff; }
</style>
</head>
<body><main><div class="icon">${icon}</div><h1>${esc(title)}</h1><p>${esc(body)}</p>${form}</main></body>
</html>`;
}
