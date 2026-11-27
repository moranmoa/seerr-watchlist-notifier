/** Episode key in the form S01E02. */
export function episodeKey(season, episode) {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

function serverUrl({ ip, port, useSsl, urlBase }) {
  if (!ip) return '';
  return `${useSsl ? 'https' : 'http'}://${ip}${port ? `:${port}` : ''}${urlBase || ''}`.replace(/\/+$/, '');
}

export class JellyfinClient {
  constructor({ url, apiKey, fetchImpl = fetch }) {
    this.url = url;
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
  }

  /**
   * Same auth header Seerr uses. Jellyfin 10.11+ turns the older X-Emby-Token
   * header off by default and answers 401 to it.
   */
  headers() {
    return {
      Authorization: `MediaBrowser Client="Seerr Watchlist Notifier", Device="Seerr Watchlist Notifier", DeviceId="seerr-watchlist-notifier", Version="1", Token="${this.apiKey}"`,
      Accept: 'application/json',
    };
  }

  async ping() {
    const res = await this.fetch(`${this.url}/System/Info`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Jellyfin answered ${res.status}${res.status === 401 ? ' (wrong API key?)' : ''}`);
    const info = await res.json();
    return `${info.ServerName || 'Jellyfin'} ${info.Version || ''}`.trim();
  }

  /** Returns the episode keys that actually exist on disk for a series. */
  async getEpisodes(seriesId) {
    const res = await this.fetch(
      `${this.url}/Shows/${encodeURIComponent(seriesId)}/Episodes?IsMissing=false&Fields=LocationType`,
      { headers: this.headers() }
    );
    if (!res.ok) throw new Error(`Jellyfin episodes for ${seriesId} failed: ${res.status}`);
    const data = await res.json();
    return (data.Items || [])
      .filter((e) => e.LocationType !== 'Virtual' && e.ParentIndexNumber != null && e.IndexNumber != null)
      .map((e) => episodeKey(e.ParentIndexNumber, e.IndexNumber));
  }
}

export class PlexClient {
  constructor({ url, token, fetchImpl = fetch }) {
    this.url = url;
    this.token = token;
    this.fetch = fetchImpl;
  }

  async ping() {
    const res = await this.fetch(`${this.url}/`, {
      headers: { 'X-Plex-Token': this.token, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Plex answered ${res.status}${res.status === 401 ? ' (wrong token?)' : ''}`);
    const mc = (await res.json()).MediaContainer || {};
    return `${mc.friendlyName || 'Plex'} ${mc.version || ''}`.trim();
  }

  async getEpisodes(ratingKey) {
    const res = await this.fetch(`${this.url}/library/metadata/${encodeURIComponent(ratingKey)}/allLeaves`, {
      headers: { 'X-Plex-Token': this.token, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Plex episodes for ${ratingKey} failed: ${res.status}`);
    const data = await res.json();
    return (data.MediaContainer?.Metadata || [])
      .filter((e) => e.parentIndex != null && e.index != null)
      .map((e) => episodeKey(e.parentIndex, e.index));
  }
}

/**
 * Builds the Jellyfin and Plex clients. Env overrides win; otherwise the
 * connection details are read from Seerr's own settings.
 */
export async function createMediaServers(config, seerr, fetchImpl = fetch) {
  const servers = { jellyfin: null, plex: null };

  let jfUrl = config.jellyfinUrl;
  let jfKey = config.jellyfinApiKey;
  if (!jfUrl || !jfKey) {
    try {
      const s = await seerr.getJellyfinSettings();
      jfUrl ||= serverUrl(s);
      jfKey ||= s.apiKey;
    } catch {
      // Seerr is not set up with Jellyfin/Emby.
    }
  }
  if (jfUrl && jfKey) servers.jellyfin = new JellyfinClient({ url: jfUrl, apiKey: jfKey, fetchImpl });

  let plexUrl = config.plexUrl;
  if (config.plexToken) {
    if (!plexUrl) {
      try {
        plexUrl = serverUrl(await seerr.getPlexSettings());
      } catch {
        // Seerr is not set up with Plex.
      }
    }
    if (plexUrl) servers.plex = new PlexClient({ url: plexUrl, token: config.plexToken, fetchImpl });
  }

  return servers;
}
