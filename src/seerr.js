/** Minimal client for the Seerr API, authenticated with the admin API key. */
export class SeerrClient {
  constructor({ url, apiKey, fetchImpl = fetch }) {
    this.url = url;
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
  }

  async get(pathAndQuery) {
    const res = await this.fetch(`${this.url}/api/v1${pathAndQuery}`, {
      headers: { 'X-Api-Key': this.apiKey, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Seerr GET ${pathAndQuery} failed: ${res.status} ${res.statusText}`);
    }
    return res.json();
  }

  async getUsers() {
    const users = [];
    const take = 100;
    for (let skip = 0; ; skip += take) {
      const page = await this.get(`/user?take=${take}&skip=${skip}`);
      users.push(...page.results);
      if (page.results.length < take) break;
    }
    return users;
  }

  /** Works for both Seerr's own watchlist (Jellyfin/local users) and Plex watchlists. */
  async getWatchlist(userId) {
    const items = [];
    for (let page = 1; ; page++) {
      const data = await this.get(`/user/${userId}/watchlist?page=${page}`);
      items.push(...(data.results || []));
      if (!data.totalPages || page >= data.totalPages) break;
    }
    return items
      .filter((i) => i.tmdbId && (i.mediaType === 'movie' || i.mediaType === 'tv'))
      .map((i) => ({ tmdbId: Number(i.tmdbId), mediaType: i.mediaType, title: i.title }));
  }

  getMovie(tmdbId) {
    return this.get(`/movie/${tmdbId}`);
  }

  getTv(tmdbId) {
    return this.get(`/tv/${tmdbId}`);
  }

  getMainSettings() {
    return this.get('/settings/main');
  }

  getJellyfinSettings() {
    return this.get('/settings/jellyfin');
  }

  getPlexSettings() {
    return this.get('/settings/plex');
  }

  getUserNotificationSettings(userId) {
    return this.get(`/user/${userId}/settings/notifications`);
  }

  getEmailSettings() {
    return this.get('/settings/notifications/email');
  }
}
