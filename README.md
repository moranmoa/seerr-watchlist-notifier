<p align="center">
  <img src="public/logo.png" width="96" alt="">
</p>

<h1 align="center">Seerr Watchlist Notifier</h1>

<p align="center">
  Emails your <a href="https://github.com/seerr-team/seerr">Seerr</a> users when movies and new episodes from their watchlist become available.<br>
  Works with <b>Jellyfin / Emby</b> and <b>Plex</b>. Runs next to Seerr in Docker, without changing it.
</p>

<p align="center">
  <img src="docs/email.png" width="360" alt="Example email: Maleficent is available and South Park has new episodes">
</p>

## What it does

Seerr already emails people when something **they requested** becomes available. It does not tell anyone about titles that are only on their **watchlist**, and it never says "a new episode of your show is out". This service adds that.

- **Movies:** when a movie on someone's watchlist becomes available, they get an email.
- **New episodes:** when new episodes of a watchlisted show arrive on your Jellyfin or Plex server, they get an email listing them, for example `S02E05–S02E07`.
- **One email per person per check**, listing everything new, in the same look as Seerr's own emails.
- **No duplicates:** titles a user requested are left to Seerr's own "now available" email (can be switched off).
- **No floods:** turning it on, or adding an already-available title to a watchlist, sends nothing. Only what's new from then on.
- **Unsubscribe link** in every email, with a one-click unsubscribe button in Gmail and Outlook.
- **Admin page** to switch everything on or off, choose movies/episodes, pick users, send a test email and see what was sent.
- **Sign in with your Seerr admin account.** No extra passwords to manage.
- English or Hebrew emails.

<p align="center">
  <img src="docs/dashboard.png" width="800" alt="The admin page: notification switches, status, recent emails and the user list">
</p>

## How it works

Every 30 minutes (you can change this), the service:

1. Reads your Seerr users and each user's watchlist through Seerr's API. For Jellyfin users this is Seerr's own watchlist; for Plex users it's their Plex watchlist.
2. Checks which watchlisted titles are available in Seerr. For shows, it asks Jellyfin (or Plex) which episodes exist.
3. Compares with the previous check and emails each user what's new, using the email (SMTP) settings you already have in Seerr.

The first time it sees a title for a user it only takes note of it. If an email fails, the same items are tried again on the next check.

## Installation

You need Docker, a running Seerr, and email set up in Seerr (**Settings → Notifications → Email**). Users need an email address in their Seerr profile.

### 1. Create a `docker-compose.yml`

```yaml
services:
  watchlist-notifier:
    image: ghcr.io/moranmoa/seerr-watchlist-notifier:latest
    container_name: seerr-watchlist-notifier
    restart: unless-stopped
    ports:
      - "5056:5056"
    volumes:
      - ./data:/data
    labels:
      - com.centurylinklabs.watchtower.enable=true
    environment:
      TZ: Europe/London

  # Optional: keeps the notifier up to date automatically.
  # Leave this out if you already run Watchtower.
  watchtower:
    image: containrrr/watchtower
    container_name: watchtower
    restart: unless-stopped
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      WATCHTOWER_LABEL_ENABLE: "true"
      WATCHTOWER_POLL_INTERVAL: "3600"
      WATCHTOWER_CLEANUP: "true"
```

If Seerr runs in Docker on the same host, put both on the same Docker network so the notifier can reach Seerr by its container name (for example `http://seerr:5055`).

### 2. Start it

```sh
docker compose up -d
```

The image is published for `amd64` and `arm64`. Settings and history are kept in `./data`.

### 3. First-time setup

1. Open `http://<your-server>:5056`.
2. Sign in with your **Seerr admin account** (email and password, or your Jellyfin username and password). The first time, also enter the Seerr address. The service reads Seerr's API key on its own, and picks up your Jellyfin server from Seerr.
3. Open **⚙ Settings**, click **Test connection** under Jellyfin (or add a Plex token, see below) and send a **test email**.
4. Switch **Send email notifications** on.

<p align="center">
  <img src="docs/login.png" width="420" alt="Sign-in screen">
</p>

## Using it

**Main page**

| Part | What it's for |
|---|---|
| **Send email notifications** | The main switch. When it's off nothing is checked or sent. |
| **Movies / New episodes** | Choose what people hear about. |
| **Skip what Seerr already sent** | Don't email about titles a user requested when Seerr's own "now available" email goes to them. For shows, episodes are only skipped once the whole request is available (that is when Seerr sends its email). A request that includes a season that has not aired yet is not complete, so those emails still come from here. |
| **Status** | Last and next check, how many emails went out, and any warnings. **↻ Check now** runs a check right away. |
| **Recent emails** | Who got an email and about what. |
| **Users** | Switch emails on or off per person. **Add new Seerr users automatically** decides whether people who join Seerr later start with emails on or off. Users without a real email address in Seerr are skipped. |

**Settings** (the ⚙ button) holds the one-time setup:

| Section | |
|---|---|
| **Seerr** | Address and API key. Filled in when you sign in as admin. |
| **Jellyfin** | Leave empty to use the server set up in Seerr. **Test connection** shows whether episode tracking is on. |
| **Plex** | Needs a [Plex token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/) for episode tracking. Without it, shows on Plex are checked per season. |
| **Unsubscribe link** | The public address for unsubscribe links (see below). |
| **General** | How often to check, and the email language. |
| **Test email** | Sends a test using Seerr's email settings. |

<p align="center">
  <img src="docs/settings.png" width="800" alt="The Settings panel">
</p>

### Unsubscribe link (optional)

Each email can have an **Unsubscribe** link. The link is signed per user, so it works without signing in but can't be guessed. Opening it shows a page with a button. Users can also switch emails back on there.

<p align="center">
  <img src="docs/unsubscribe.png" width="380" alt="Unsubscribe page">
</p>

The link has to work from the internet, so put the service behind your reverse proxy and expose **only** the `/unsubscribe/` path. Keep the admin page on your local network. Example for nginx:

```nginx
server {
    listen 443 ssl;
    server_name notify.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location ^~ /unsubscribe/ {
        proxy_pass http://192.168.1.10:5056;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location / { return 404; }
}
```

Then enter `https://notify.example.com` under **Settings → Unsubscribe link**. Until you do, emails are sent without the link.

## Updates

Every change to `main` is tested and published as `ghcr.io/moranmoa/seerr-watchlist-notifier:latest`. Version tags such as `v0.5.0` also publish `0.5.0` and `0.5`. With Watchtower the container updates itself within an hour. To update by hand:

```sh
docker compose pull && docker compose up -d
```

To stay on a fixed version, use a version tag instead of `latest`.

## Configuration

Everything can be set on the Settings page. These environment variables are optional; a value saved on the page wins.

| Variable | Description |
|---|---|
| `SEERR_URL` | Address the service uses to reach Seerr, e.g. `http://seerr:5055` |
| `SEERR_API_KEY` | Seerr API key (Seerr → Settings → General) |
| `SEERR_PUBLIC_URL` | Address used for links in emails. Default: Seerr's *Application URL* |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY` | Jellyfin server. Default: read from Seerr |
| `PLEX_URL`, `PLEX_TOKEN` | Plex server and token. The address defaults to Seerr's |
| `NOTIFIER_PUBLIC_URL` | Public address for unsubscribe links |
| `ADMIN_PASSWORD` | Fallback sign-in (any username + this password) for when Seerr can't be used |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Use these instead of Seerr's email settings |
| `PORT` | Port of the admin page, default `5056` |
| `DATA_DIR` | Where settings and history are kept, default `/data` |
| `TZ` | Time zone, e.g. `Europe/London` |

## Notes

- Only Seerr users with the **Admin** or **Manage Settings** permission can sign in. Admins who only sign in to Seerr through Plex need a local password in Seerr, or the `ADMIN_PASSWORD` fallback.
- Jellyfin users who have no email in Seerr are shown as "No email address in Seerr" and skipped until they add one in their Seerr profile.
- This is an independent project and is not part of Seerr.

## Development

```sh
npm install
npm test
SEERR_URL=http://localhost:5055 npm start
```

Then open `http://localhost:5056`.

## License

MIT
