import nodemailer from 'nodemailer';

const TEXT = {
  en: {
    dir: 'ltr',
    subjectOne: (app, title) => `${title} is now available on ${app}`,
    subjectMany: (app, n) => `${n} items from your watchlist are now available on ${app}`,
    hello: (name) => `Hi ${name},`,
    intro: 'Good news! Items from your watchlist are ready to watch:',
    movie: 'Now available to watch',
    episodes: (list) => `New episodes: ${list}`,
    seasons: (list) => `New seasons: ${list}`,
    open: 'Open',
    footer: (app) => `You get this email because these titles are on your ${app} watchlist.`,
    unsubscribe: 'Unsubscribe from these emails',
    testSubject: (app) => `${app} watchlist notifier: test email`,
    testBody: 'If you can read this, email notifications are working.',
  },
  he: {
    dir: 'rtl',
    subjectOne: (app, title) => `${title} זמין עכשיו ב-${app}`,
    subjectMany: (app, n) => `${n} פריטים מרשימת הצפייה שלך זמינים עכשיו ב-${app}`,
    hello: (name) => `שלום ${name},`,
    intro: 'חדשות טובות! פריטים מרשימת הצפייה שלך מוכנים לצפייה:',
    movie: 'זמין עכשיו לצפייה',
    episodes: (list) => `פרקים חדשים: ${list}`,
    seasons: (list) => `עונות חדשות: ${list}`,
    open: 'פתח',
    footer: (app) => `קיבלת את המייל הזה כי הכותרים האלה נמצאים ברשימת הצפייה שלך ב-${app}.`,
    unsubscribe: 'להפסקת המיילים האלה',
    testSubject: (app) => `${app}: מייל בדיקה של התראות רשימת הצפייה`,
    testBody: 'אם אתה רואה את המייל הזה, התראות המייל עובדות.',
  },
};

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

export function renderDigest({ user, items, lang, appTitle, unsubscribeUrl }) {
  const t = TEXT[lang] || TEXT.en;
  const name = user.displayName || user.username || user.email;
  const subject = items.length === 1 ? t.subjectOne(appTitle, items[0].title) : t.subjectMany(appTitle, items.length);

  const line = (n) =>
    n.kind === 'movie' ? t.movie : n.kind === 'seasons' ? t.seasons(n.added.join(', ')) : t.episodes(formatEpisodes(n.added));

  const rows = items
    .map((n) => {
      const poster = n.posterPath
        ? `<img src="https://image.tmdb.org/t/p/w154${esc(n.posterPath)}" width="77" style="border-radius:6px;display:block" alt="">`
        : '';
      return `<tr>
  <td style="padding:8px;vertical-align:top;width:77px">${poster}</td>
  <td style="padding:8px;vertical-align:top">
    <div style="font-size:16px;font-weight:bold">${esc(n.title)}${n.year ? ` (${esc(n.year)})` : ''}</div>
    <div style="color:#555;margin:4px 0 10px">${esc(line(n))}</div>
    <a href="${esc(n.url)}" style="background:#6366f1;color:#fff;padding:6px 14px;border-radius:6px;text-decoration:none">${t.open}</a>
  </td>
</tr>`;
    })
    .join('\n');

  const html = `<!doctype html><html dir="${t.dir}"><body style="font-family:Arial,sans-serif;color:#222;direction:${t.dir}">
<p>${esc(t.hello(name))}</p>
<p>${esc(t.intro)}</p>
<table cellspacing="0" cellpadding="0" style="border-collapse:collapse">${rows}</table>
<p style="color:#888;font-size:12px;margin-top:24px">${esc(t.footer(appTitle))}${
    unsubscribeUrl ? `<br><a href="${esc(unsubscribeUrl)}" style="color:#888">${esc(t.unsubscribe)}</a>` : ''
  }</p>
</body></html>`;

  const text = [
    t.hello(name), '', t.intro, '',
    ...items.map((n) => `- ${n.title}: ${line(n)}\n  ${n.url}`),
    '', t.footer(appTitle),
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
  constructor({ getTransport, getLanguage, getAppTitle, getUnsubscribeUrl = () => null }) {
    this.getTransport = getTransport;
    this.getLanguage = getLanguage;
    this.getAppTitle = getAppTitle;
    this.getUnsubscribeUrl = getUnsubscribeUrl;
  }

  async sendDigest(user, items) {
    const { transport, from } = await this.getTransport();
    const unsubscribeUrl = this.getUnsubscribeUrl(user);
    const msg = renderDigest({ user, items, lang: this.getLanguage(), appTitle: await this.getAppTitle(), unsubscribeUrl });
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
