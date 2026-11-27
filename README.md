# Seerr Watchlist Notifier

A small companion service for [Seerr](https://github.com/seerr-team/seerr) (formerly Jellyseerr/Overseerr). It emails each user when something on their Seerr watchlist becomes available:

- **Movies:** when a watchlisted movie becomes available.
- **TV shows:** when new episodes of a watchlisted show arrive (for example, the weekly episode of an ongoing series).

It works with **Jellyfin/Emby** (Seerr's own watchlist) and **Plex** (Plex watchlists). Seerr itself is not modified; the service talks to Seerr's API.

An admin settings page lets you turn notifications on or off, choose what to notify about, set the check interval and email language (English/Hebrew), switch off individual users, send a test email and see recent emails.

## How it works

Every N minutes the service:

1. Reads all Seerr users that have an email address.
2. Reads each user's watchlist from Seerr.
3. Checks each item's availability in Seerr. For shows, it lists the episodes on your Jellyfin or Plex server.
4. Compares this with the previous check and sends each user **one email** listing what's new.

The first time an item is seen for a user, it is only recorded. Turning the service on, or adding an already-available title to a watchlist, does not send a flood of emails. If an email fails to send, the same items are retried on the next check.

## Setup

1. Make sure email is set up in Seerr (**Settings → Notifications → Email**) and that users have an email address. The service reuses those SMTP settings. You can also give it its own SMTP settings instead (see below).
2. Copy `docker-compose.example.yml` to `docker-compose.yml` and run:

   ```sh
   docker compose up -d
   ```

3. Open `http://<host>:5056` and **sign in with your Seerr admin account** (local email/password or Jellyfin username/password). The first time, also enter the Seerr address. The service then reads Seerr's API key by itself, and Jellyfin is picked up from Seerr as well; you can also set Jellyfin and Plex (token) in **Settings** for episode tracking.
4. Open **Settings**, send a test email, then switch **Send email notifications** on.

Only Seerr users with the *Admin* or *Manage Settings* permission can sign in. Plex-only admins who sign in to Seerr through Plex need a local password in Seerr, or can use the `ADMIN_PASSWORD` fallback below.

On the main page you choose movies and/or episodes, see the status and recent emails, and switch users on or off. **Add new Seerr users automatically** decides whether people who join Seerr later get emails right away or start switched off.

## Unsubscribe link

Each email can carry an **Unsubscribe** link, plus the `List-Unsubscribe` headers that make Gmail and Outlook show their own unsubscribe button. The link is signed per user, so it works without signing in but can't be guessed. Opening it shows a page with a button. A user who unsubscribes is switched off in the user list, and can switch emails back on from the same page.

The link must be reachable from the internet. Set **Settings → Unsubscribe link → Public address** (or `NOTIFIER_PUBLIC_URL`) to an address your reverse proxy forwards to this service, and expose **only** the `/unsubscribe/` path. Keep the rest (the settings page and `/api/`) on your LAN. Example for nginx:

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

Without a public address, emails are sent without the link.

## Updates

Every push to `main` is tested and published as `ghcr.io/moranmoa/seerr-watchlist-notifier:latest` (amd64 and arm64). Version tags such as `v1.2.0` also publish `1.2.0` and `1.2`. The example compose file includes [Watchtower](https://containrrr.dev/watchtower/), which checks hourly and updates the container when a new `latest` image appears. Settings and state in `/data` are kept across updates.

## Configuration

Connections are normally set on the settings page. The environment variables below are optional defaults; a value saved on the page wins.

| Variable | Required | Description |
|---|---|---|
| `SEERR_URL` | on page or here | Address the service uses to reach Seerr, e.g. `http://seerr:5055` |
| `SEERR_API_KEY` | on page or here | Seerr API key |
| `ADMIN_PASSWORD` | no | Fallback sign-in (any username + this password) for when Seerr can't be used |
| `SEERR_PUBLIC_URL` | no | Address used in email links. Default: Seerr's *Application URL* setting |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY` | no | Also on the settings page. Default: read from Seerr |
| `PLEX_TOKEN` | Plex only | Needed for episode-level checks on Plex. Without it, shows on Plex are checked per season |
| `PLEX_URL` | no | Default: read from Seerr's Plex settings |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | no | Use these instead of Seerr's email settings |
| `NOTIFIER_PUBLIC_URL` | no | Public address for unsubscribe links (also on the settings page) |
| `PORT` | no | Settings page port, default `5056` |
| `DATA_DIR` | no | Where settings and state are stored, default `/data` in Docker |

Settings changed on the page are saved in `/data/settings.json`. Keep `/data` on a volume.

## Development

```sh
npm install
npm test
SEERR_URL=http://localhost:5055 SEERR_API_KEY=... npm start
```

## License

MIT
