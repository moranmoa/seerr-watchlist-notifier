import { isEmail } from './users.js';

const STATUS_PARTIALLY_AVAILABLE = 4;
const STATUS_AVAILABLE = 5;
const HISTORY_LIMIT = 100;

/**
 * One pass over every user's watchlist.
 *
 * The first time an item is seen for a user it is only recorded (a baseline),
 * so turning the service on, or adding an already-available title to a
 * watchlist, never sends a flood of emails. After that, a user is emailed when:
 *  - a watchlisted movie changes to "available", or
 *  - a watchlisted show gets episodes that were not there before.
 *
 * State for a user is saved only after their email was sent, so a failed send
 * is retried on the next run.
 */
export async function runCheck({
  seerr, mediaServers, settings, state, mailer, links, onUsers,
  seerrSendsAvailableEmail = async () => false, // (user) => does Seerr email this user when a request is available?
  log = console,
}) {
  const summary = { users: 0, items: 0, emails: 0, errors: [] };
  const mediaCache = new Map();
  const episodeCache = new Map();
  const seerrEmailCache = new Map();
  const seerrEmailsUser = (user) => cached(seerrEmailCache, user.id, () => seerrSendsAvailableEmail(user).catch(() => false));
  state.data.users ||= {};

  const allUsers = await seerr.getUsers();
  onUsers?.(allUsers); // may switch off new users, so read disabledUsers after it
  // Users are read fresh every run, so an added or changed email is used right away.
  const users = allUsers.filter(
    (u) => isEmail(u.email) && !settings.disabledUsers.includes(u.id)
  );

  for (const user of users) {
    summary.users++;
    let watchlist;
    try {
      watchlist = await seerr.getWatchlist(user.id);
    } catch (err) {
      summary.errors.push(`Watchlist for ${user.displayName || user.email}: ${err.message}`);
      continue;
    }

    const prevItems = state.data.users[user.id]?.items || {};
    const nextItems = {};
    const notifications = [];

    for (const item of watchlist) {
      summary.items++;
      const key = `${item.mediaType}:${item.tmdbId}`;
      const prev = prevItems[key];
      try {
        const details = await cached(mediaCache, key, () =>
          item.mediaType === 'movie' ? seerr.getMovie(item.tmdbId) : seerr.getTv(item.tmdbId)
        );
        const status = details.mediaInfo?.status;
        const base = {
          mediaType: item.mediaType,
          tmdbId: item.tmdbId,
          title: details.title || details.name || item.title,
          year: (details.releaseDate || details.firstAirDate || '').slice(0, 4),
          posterPath: details.posterPath,
          url: links.item(item.mediaType, item.tmdbId),
        };

        // Seerr itself emails the person who requested a title when it becomes available.
        const seerrCovered = settings.skipSeerrDuplicates && (await seerrEmailsUser(user))
          ? seerrCovers(item.mediaType, details.mediaInfo, user.id)
          : null;

        if (item.mediaType === 'movie') {
          const available = status === STATUS_AVAILABLE;
          nextItems[key] = { available };
          if (prev && !prev.available && available && settings.notifyMovies && !seerrCovered) {
            notifications.push({ ...base, kind: 'movie' });
          }
        } else {
          const { source, keys } = await cached(episodeCache, key, () =>
            showEpisodes(details.mediaInfo, status, mediaServers)
          );
          // Episode lists from different sources can't be compared, so a source
          // change re-baselines. An empty list (nothing on the server yet) fits any source.
          const comparable = prev && (prev.source === source || !prev.episodes?.length);
          const known = new Set(comparable ? prev.episodes : []);
          let added = keys.filter((k) => !known.has(k));
          nextItems[key] = { source, episodes: [...new Set([...known, ...keys])].sort() };
          if (seerrCovered) {
            // Drop episodes of seasons whose request just became complete: Seerr emails about those.
            added = added.filter((k) => !seerrCovered.has(Number(/^S(\d+)/.exec(k)?.[1])));
          }
          if (comparable && added.length && settings.notifyEpisodes) {
            notifications.push({ ...base, kind: source === 'seasons' ? 'seasons' : 'episodes', added: added.sort() });
          }
        }
      } catch (err) {
        summary.errors.push(`${item.title || key}: ${err.message}`);
        if (prev) nextItems[key] = prev; // keep the old state and try again next run
      }
    }

    if (notifications.length) {
      try {
        await mailer.sendDigest(user, notifications);
        summary.emails++;
        state.data.history = [
          {
            at: new Date().toISOString(),
            user: user.displayName || user.email,
            items: notifications.map((n) => n.title + (n.added ? ` (${n.added.join(', ')})` : '')),
          },
          ...(state.data.history || []),
        ].slice(0, HISTORY_LIMIT);
      } catch (err) {
        summary.errors.push(`Email to ${user.email}: ${err.message}`);
        continue; // do not save, so the same items are sent next run
      }
    }

    // Items removed from the watchlist drop out here; re-adding one starts a fresh baseline.
    state.data.users[user.id] = { items: nextItems };
  }

  for (const e of summary.errors) log.warn(`[check] ${e}`);
  return summary;
}

const REQUEST_APPROVED = 2;
const REQUEST_COMPLETED = 5;

/**
 * What Seerr's own "available" email covers for this user, or null if nothing.
 *
 * Seerr emails the requester once a whole request is available: for a movie,
 * when the movie is; for a show, when every season in that request is. A
 * request that includes a season not out yet stays incomplete, so Seerr sends
 * nothing and our email must not skip anything for it.
 *
 * Returns {'all'} for a requested movie, or the set of season numbers whose
 * requests are now complete.
 */
function seerrCovers(mediaType, mediaInfo, userId) {
  const mine = (mediaInfo?.requests || []).filter(
    (r) => r.requestedBy?.id === userId && (r.status === REQUEST_APPROVED || r.status === REQUEST_COMPLETED) && !r.is4k
  );
  if (!mine.length) return null;
  if (mediaType === 'movie') return new Set(['all']);

  const available = new Set(
    (mediaInfo?.seasons || []).filter((s) => s.status === STATUS_AVAILABLE).map((s) => s.seasonNumber)
  );
  const covered = new Set();
  for (const r of mine) {
    const seasons = (r.seasons || []).map((s) => s.seasonNumber);
    const complete = seasons.length
      ? seasons.every((n) => available.has(n))
      : mediaInfo?.status === STATUS_AVAILABLE;
    if (!complete) continue;
    if (seasons.length) seasons.forEach((n) => covered.add(n));
    else available.forEach((n) => covered.add(n));
  }
  return covered.size ? covered : null;
}

async function cached(map, key, fn) {
  if (!map.has(key)) map.set(key, fn());
  return map.get(key);
}

/**
 * Lists which episodes of a show are available. Uses the media server when
 * it can, and falls back to Seerr's season status (whole seasons only).
 */
async function showEpisodes(mediaInfo, status, { jellyfin, plex }) {
  if (status !== STATUS_AVAILABLE && status !== STATUS_PARTIALLY_AVAILABLE) {
    return { source: 'none', keys: [] }; // nothing on the server yet
  }
  const source = pickSource(mediaInfo, jellyfin, plex);
  if (source === 'jellyfin') return { source, keys: await jellyfin.getEpisodes(mediaInfo.jellyfinMediaId) };
  if (source === 'plex') return { source, keys: await plex.getEpisodes(mediaInfo.ratingKey) };
  const keys = (mediaInfo?.seasons || [])
    .filter((s) => s.status === STATUS_AVAILABLE && s.seasonNumber > 0)
    .map((s) => `S${String(s.seasonNumber).padStart(2, '0')}`);
  return { source, keys };
}

function pickSource(mediaInfo, jellyfin, plex) {
  if (jellyfin && mediaInfo?.jellyfinMediaId) return 'jellyfin';
  if (plex && mediaInfo?.ratingKey) return 'plex';
  return 'seasons';
}
