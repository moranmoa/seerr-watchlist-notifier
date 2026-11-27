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
2. Copy `docker-compose.example.yml` to `docker-compose.yml`, set `ADMIN_PASSWORD` and run:

   ```sh
   docker compose up -d
   ```

3. Open `http://<host>:5056` and sign in with any username and the `ADMIN_PASSWORD`. The **Settings** panel opens. Enter the Seerr address and API key (from Seerr's **Settings → General**), click **Test connection** and save. Jellyfin is picked up from Seerr automatically; the test shows which server episodes will be read from.
4. Send a test email from **Settings**, then switch **Send email notifications** on.

On the main page you choose movies and/or episodes, see the status and recent emails, and switch users on or off. **Add new Seerr users automatically** decides whether people who join Seerr later get emails right away or start switched off.

## Updates

Every push to `main` is tested and published as `ghcr.io/moranmoa/seerr-watchlist-notifier:latest` (amd64 and arm64). Version tags such as `v1.2.0` also publish `1.2.0` and `1.2`. The example compose file includes [Watchtower](https://containrrr.dev/watchtower/), which checks hourly and updates the container when a new `latest` image appears. Settings and state in `/data` are kept across updates.

## Configuration

Connections are normally set on the settings page. The environment variables below are optional defaults; a value saved on the page wins.

| Variable | Required | Description |
|---|---|---|
| `SEERR_URL` | on page or here | Address the service uses to reach Seerr, e.g. `http://seerr:5055` |
| `SEERR_API_KEY` | on page or here | Seerr API key |
| `ADMIN_PASSWORD` | recommended | Password for the settings page. Without it the page is open |
| `SEERR_PUBLIC_URL` | no | Address used in email links. Default: Seerr's *Application URL* setting |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY` | no | Only if Jellyfin must be reached at a different address than Seerr uses. Default: read from Seerr |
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
