import nodemailer from 'nodemailer';

const TEXT = {
  en: {
    dir: 'ltr',
    subjectOne: (app, title) => `${title} is now available on ${app}`,
    subjectMany: (app, n) => `${n} items from your watchlist are now available on ${app}`,
    hello: (name) => `Hi, ${name}!`,
    intro: (n) => (n === 1 ? 'An item from your watchlist is now available:' : 'These items from your watchlist are now available:'),
    status: 'Status',
    movie: 'Available to watch',
    newEpisodes: 'New episodes',
    newSeasons: 'New seasons',
    button: (app) => `View Media in ${app}`,
    footer: (app) => `You get this email because these titles are on your ${app} watchlist.`,
    unsubscribe: 'Unsubscribe from these emails',
    testSubject: (app) => `${app} watchlist notifier: test email`,
    testBody: 'If you can read this, email notifications are working.',
  },
  he: {
    dir: 'rtl',
    subjectOne: (app, title) => `${title} זמין עכשיו ב-${app}`,
    subjectMany: (app, n) => `${n} פריטים מרשימת הצפייה שלך זמינים עכשיו ב-${app}`,
    hello: (name) => `היי, ${name}!`,
    intro: (n) => (n === 1 ? 'פריט מרשימת הצפייה שלך זמין עכשיו:' : 'הפריטים האלה מרשימת הצפייה שלך זמינים עכשיו:'),
    status: 'סטטוס',
    movie: 'זמין לצפייה',
    newEpisodes: 'פרקים חדשים',
    newSeasons: 'עונות חדשות',
    button: (app) => `צפייה ב-${app}`,
    footer: (app) => `קיבלת את המייל הזה כי הכותרים האלה נמצאים ברשימת הצפייה שלך ב-${app}.`,
    unsubscribe: 'להפסקת המיילים האלה',
    testSubject: (app) => `${app}: מייל בדיקה של התראות רשימת הצפייה`,
    testBody: 'אם אתה רואה את המייל הזה, התראות המייל עובדות.',
  },
};

// Hosted on GitHub so it shows in any mail client (most don't show SVG or data: images).
const OWN_LOGO = 'https://raw.githubusercontent.com/moranmoa/seerr-watchlist-notifier/main/public/logo.png';
const OWN_URL = 'https://github.com/moranmoa/seerr-watchlist-notifier';
const FONT = 'Inter, system-ui, -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, Roboto, Helvetica, Arial, sans-serif';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Shortens S01E01, S01E02, S01E03 to S01E01–S01E03 where episodes are consecutive. */
export function formatEpisodes(keys) {
  const parsed = keys.map((k) => {
    const m = /^S(\d+)E(\d+)$/.exec(k);
    return m ? { key: k, s: Number(m[1]), e: Number(m[2]) } : { key: k };
  });
  const out = [];
  for (let i = 0; i < parsed.length; i++) {
    const start = parsed[i];
    let end = start;
    while (
      start.e != null &&
      parsed[i + 1]?.s === end.s &&
      parsed[i + 1]?.e === end.e + 1
    ) {
      end = parsed[++i];
    }
    out.push(end === start ? start.key : `${start.key}–${end.key}`);
  }
  return out.join(', ');
}

/**
 * Builds the digest email. The HTML follows Seerr's own "media available"
 * email (dark background, Seerr logo, poster cards, button) so both look alike,
 * with a small "Powered by" line under the logo.
 */
export function renderDigest({ user, items, lang, appTitle, unsubscribeUrl, brand = {} }) {
  const t = TEXT[lang] || TEXT.en;
  const app = brand.appTitle || appTitle || 'Seerr';
  const name = user.displayName || user.username || user.email;
  const subject = items.length === 1 ? t.subjectOne(app, items[0].title) : t.subjectMany(app, items.length);
  const align = t.dir === 'rtl' ? 'right' : 'left';

  const detail = (n) =>
    n.kind === 'movie'
      ? [t.status, t.movie]
      : n.kind === 'seasons'
        ? [t.newSeasons, n.added.map((k) => Number(k.slice(1))).join(', ')]
        : [t.newEpisodes, formatEpisodes(n.added)];

  // A zero-width no-break space stops mail clients from turning names into links (as Seerr does).
  const safeName = esc(name).replace(/[.@]/g, (x) => x + '﻿');

  const logo = brand.logoUrl
    ? `<a href="${esc(brand.appUrl || '#')}" style="margin:0 1rem;"><img src="${esc(brand.logoUrl)}" alt="${esc(app)}" style="width:26rem;max-width:100%;"></a>`
    : `<div style="margin:0 1rem;font-size:3em;font-weight:700;">${esc(app)}</div>`;

  const cards = items
    .map((n) => {
      const poster = n.posterPath ? `https://image.tmdb.org/t/p/w600_and_h900_bestv2${n.posterPath}` : '';
      const [label, value] = detail(n);
      const bg = poster
        ? `background:linear-gradient(135deg, rgba(17,24,39,0.47) 0%, rgb(17,24,39) 75%), url(${esc(poster)}) center 25%/cover;`
        : 'background:#1f2937;';
      return `<tr><td>
  <div style="box-sizing:border-box;margin:1.5rem 0 0;width:100%;color:#fff;border-radius:.75rem;padding:1rem;border:1px solid rgb(100,100,100);${bg}">
    <table style="color:#fff;width:100%;" cellspacing="0" cellpadding="0" dir="${t.dir}">
      <tr>
        <td style="vertical-align:top;text-align:${align};">
          <a href="${esc(n.url)}" style="display:block;max-width:20rem;color:#fff;font-weight:700;text-decoration:none;margin:0 0 5px;font-size:1.3em;line-height:1.25em;">${esc(n.title)}${n.year ? ` (${esc(n.year)})` : ''}</a>
          <div style="color:#d1d5db;font-size:.975em;line-height:1.45em;padding:.25rem 0;">
            <b style="color:#9ca3af;font-weight:700;">${esc(label)}&nbsp;</b>${esc(value)}
          </div>
        </td>
        ${poster ? `<td style="width:7rem;vertical-align:top;"><a href="${esc(n.url)}" style="display:block;width:7rem;overflow:hidden;border-radius:.375rem;"><img alt="" src="${esc(poster)}" style="display:block;width:100%;border:none;"></a></td>` : ''}
      </tr>
    </table>
  </div>
  <a href="${esc(n.url)}" style="display:block;margin:1rem 3rem 0;text-decoration:none;font-size:1em;line-height:2.25em;">
    <span style="padding:.2rem;font-weight:500;text-align:center;border-radius:10px;background-color:rgb(99,102,241);color:#fff;display:block;border:1px solid rgba(255,255,255,0.2);">${esc(t.button(app))}</span>
  </a>
</td></tr>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html dir="${t.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>@media only screen and (max-width:600px){table.main{width:100% !important;}}</style></head>
<body style="margin:0;">
<div dir="${t.dir}" style="display:block;background-color:#111827;padding:2.5rem 0;">
  <table class="main" style="margin:0 auto;font-family:${FONT};color:#fff;font-size:16px;width:26rem;" cellspacing="0" cellpadding="0">
    <tr><td style="text-align:center;">${logo}</td></tr>
    <tr><td style="text-align:center;padding-top:.5rem;">
      <a href="${OWN_URL}" style="color:#9ca3af;font-size:12px;text-decoration:none;">
        <img src="${OWN_LOGO}" alt="" width="16" height="16" style="width:16px;height:16px;vertical-align:middle;border-radius:4px;border:0;">
        <span style="vertical-align:middle;">&nbsp;Powered by Watchlist Notifier</span>
      </a>
    </td></tr>
    <tr><td style="text-align:center;"><div style="margin:1rem 0 0;font-size:1.25em;">${t.hello(safeName)}</div></td></tr>
    <tr><td style="text-align:center;"><div style="margin:1rem 0 0;font-size:1.25em;">${esc(t.intro(items.length))}</div></td></tr>
    ${cards}
    <tr><td style="text-align:center;padding-top:2rem;color:#9ca3af;font-size:12px;line-height:1.5;">
      ${esc(t.footer(app))}${unsubscribeUrl ? `<br><a href="${esc(unsubscribeUrl)}" style="color:#9ca3af;">${esc(t.unsubscribe)}</a>` : ''}
    </td></tr>
  </table>
</div>
</body></html>`;

  const text = [
    t.hello(name), '', t.intro(items.length), '',
    ...items.map((n) => `- ${n.title}: ${detail(n).join(' ')}\n  ${n.url}`),
    '', t.footer(app),
    ...(unsubscribeUrl ? [`${t.unsubscribe}: ${unsubscribeUrl}`] : []),
  ].join('\n');
  return { subject, html, text };
}

/** Builds the SMTP transport from env overrides or from Seerr's email settings. */
export async function createTransport(config, seerr) {
  if (config.smtp.host) {
    const s = config.smtp;
    return {
      from: s.from || s.user,
      transport: nodemailer.createTransport({
        host: s.host,
        port: s.port,
        secure: s.secure,
        auth: s.user ? { user: s.user, pass: s.pass } : undefined,
      }),
    };
  }
  const email = await seerr.getEmailSettings();
  const o = email.options || {};
  if (!o.smtpHost) throw new Error('No SMTP settings: set SMTP_HOST or configure email in Seerr.');
  return {
    from: o.senderName ? `"${o.senderName}" <${o.emailFrom}>` : o.emailFrom,
    transport: nodemailer.createTransport({
      host: o.smtpHost,
      port: o.smtpPort,
      secure: o.secure,
      ignoreTLS: o.ignoreTls,
      requireTLS: o.requireTls,
      auth: o.authUser ? { user: o.authUser, pass: o.authPass } : undefined,
      tls: { rejectUnauthorized: !o.allowSelfSigned },
    }),
  };
}

export class Mailer {
  /** getTransport is called per send, so SMTP changes in Seerr are picked up. */
  constructor({ getTransport, getLanguage, getAppTitle, getBrand = async () => ({}), getUnsubscribeUrl = () => null }) {
    this.getBrand = getBrand;
    this.getTransport = getTransport;
    this.getLanguage = getLanguage;
    this.getAppTitle = getAppTitle;
    this.getUnsubscribeUrl = getUnsubscribeUrl;
  }

  async sendDigest(user, items) {
    const { transport, from } = await this.getTransport();
    const unsubscribeUrl = this.getUnsubscribeUrl(user);
    const brand = await this.getBrand().catch(() => ({}));
    const msg = renderDigest({ user, items, lang: this.getLanguage(), appTitle: await this.getAppTitle(), unsubscribeUrl, brand });
    // Lets Gmail/Outlook show their own one-click "Unsubscribe" button (RFC 8058).
    const headers = unsubscribeUrl
      ? { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
      : {};
    await transport.sendMail({ from, to: user.email, headers, ...msg });
  }

  async sendTest(to) {
    const { transport, from } = await this.getTransport();
    const t = TEXT[this.getLanguage()] || TEXT.en;
    const app = await this.getAppTitle();
    await transport.sendMail({ from, to, subject: t.testSubject(app), text: t.testBody });
  }
}
