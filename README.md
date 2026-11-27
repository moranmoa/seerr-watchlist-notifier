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

1. In Seerr, copy the API key from **Settings → General**.
2. Make sure email is set up in Seerr (**Settings → Notifications → Email**) and that users have an email address. The service reuses those SMTP settings. You can also give it its own SMTP settings instead (see below).
3. Copy `docker-compose.example.yml` to `docker-compose.yml`, fill in the values and run:

   ```sh
   docker compose up -d
   ```

4. Open `http://<host>:5056`, sign in with any username and the `ADMIN_PASSWORD`, send a test email and switch **Enable notifications** on.

## Updates

Every push to `main` is tested and published as `ghcr.io/moranmoa/seerr-watchlist-notifier:latest` (amd64 and arm64). Version tags such as `v1.2.0` also publish `1.2.0` and `1.2`. The example compose file includes [Watchtower](https://containrrr.dev/watchtower/), which checks hourly and updates the container when a new `latest` image appears. Settings and state in `/data` are kept across updates.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `SEERR_URL` | yes | Address the service uses to reach Seerr, e.g. `http://seerr:5055` |
| `SEERR_API_KEY` | yes | Seerr API key |
| `ADMIN_PASSWORD` | recommended | Password for the settings page. Without it the page is open |
| `SEERR_PUBLIC_URL` | no | Address used in email links. Default: Seerr's *Application URL* setting |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY` | no | Default: read from Seerr's Jellyfin settings |
| `PLEX_TOKEN` | Plex only | Needed for episode-level checks on Plex. Without it, shows on Plex are checked per season |
| `PLEX_URL` | no | Default: read from Seerr's Plex settings |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | no | Use these instead of Seerr's email settings |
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
