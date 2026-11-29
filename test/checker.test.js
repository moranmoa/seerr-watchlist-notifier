import test from 'node:test';
import assert from 'node:assert/strict';
import { runCheck } from '../src/checker.js';
import { formatEpisodes, renderDigest } from '../src/mailer.js';
import { defaultSettings } from '../src/config.js';
import { applyNewUsers } from '../src/users.js';

function setup() {
  const db = {
    users: [
      { id: 1, displayName: 'Dana', email: 'dana@example.com' },
      { id: 2, displayName: 'NoMail', email: '' },
    ],
    watchlists: { 1: [{ tmdbId: 10, mediaType: 'movie', title: 'Film' }, { tmdbId: 20, mediaType: 'tv', title: 'Show' }] },
    movies: { 10: { title: 'Film', mediaInfo: { status: 3 } } },
    tv: { 20: { name: 'Show', mediaInfo: { status: 4, jellyfinMediaId: 'jf20' } } },
    episodes: { jf20: ['S01E01', 'S01E02'] },
  };
  const seerr = {
    getUsers: async () => db.users,
    getWatchlist: async (id) => db.watchlists[id] || [],
    getMovie: async (id) => db.movies[id],
    getTv: async (id) => db.tv[id],
  };
  const jellyfin = { getEpisodes: async (id) => db.episodes[id] };
  const sent = [];
  const mailer = { sendDigest: async (user, items) => sent.push({ user, items }) };
  const state = { data: {} };
  const settings = structuredClone(defaultSettings);
  const run = () =>
    runCheck({
      seerr,
      mediaServers: { jellyfin, plex: null },
      settings,
      state,
      mailer,
      links: { item: (t, id) => `http://seerr/${t}/${id}` },
      seerrSendsAvailableEmail: async () => Boolean(db.seerrEmails),
      log: { warn() {} },
    });
  return { db, sent, state, settings, run, mailer };
}

test('first run only records a baseline', async () => {
  const { run, sent, state } = setup();
  const summary = await run();
  assert.equal(summary.emails, 0);
  assert.equal(sent.length, 0);
  assert.deepEqual(state.data.users[1].items['tv:20'].episodes, ['S01E01', 'S01E02']);
  assert.equal(state.data.users[2], undefined, 'users without email are skipped');
});

test('new episodes and newly available movies are emailed once', async () => {
  const { db, run, sent } = setup();
  await run();
  db.episodes.jf20.push('S01E03', 'S01E04');
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent.length, 1, 'one digest email per user');
  const items = sent[0].items;
  assert.equal(items.length, 2);
  assert.deepEqual(items.find((i) => i.kind === 'movie').url, 'http://seerr/movie/10');
  assert.deepEqual(items.find((i) => i.kind === 'episodes').added, ['S01E03', 'S01E04']);

  await run();
  assert.equal(sent.length, 1, 'nothing new, nothing sent');
});

test('a failed send is retried next run', async () => {
  const { db, run, sent, mailer } = setup();
  await run();
  db.episodes.jf20.push('S01E03');
  const real = mailer.sendDigest;
  mailer.sendDigest = async () => { throw new Error('SMTP down'); };
  const summary = await run();
  assert.equal(summary.errors.length, 1);
  mailer.sendDigest = real;
  await run();
  assert.deepEqual(sent[0].items[0].added, ['S01E03']);
});

test('a show that was not on the server yet notifies when it arrives', async () => {
  const { db, run, sent } = setup();
  db.tv[20].mediaInfo = { status: 2 };
  await run();
  db.tv[20].mediaInfo = { status: 4, jellyfinMediaId: 'jf20' };
  await run();
  assert.deepEqual(sent[0].items[0].added, ['S01E01', 'S01E02']);
});

test('removing and re-adding an item starts a new baseline', async () => {
  const { db, run, sent } = setup();
  await run();
  const saved = db.watchlists[1];
  db.watchlists[1] = [];
  await run();
  db.watchlists[1] = saved;
  db.episodes.jf20.push('S01E03');
  await run();
  assert.equal(sent.length, 0);
});

test('disabled users and switched-off kinds get nothing', async () => {
  const { db, run, sent, settings } = setup();
  await run();
  settings.notifyEpisodes = false;
  db.episodes.jf20.push('S01E03');
  await run();
  assert.equal(sent.length, 0);
  settings.disabledUsers = [1];
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent.length, 0);
});

test('new users follow the auto-add setting', () => {
  const store = { data: { autoAddNewUsers: true, disabledUsers: [], knownUsers: null } };
  store.update = (p) => Object.assign(store.data, p);
  applyNewUsers(store, [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(store.data.knownUsers, [1, 2], 'first look records everyone');
  applyNewUsers(store, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(store.data.disabledUsers, [], 'auto-add on: new user gets emails');
  store.data.autoAddNewUsers = false;
  applyNewUsers(store, [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
  assert.deepEqual(store.data.disabledUsers, [4], 'auto-add off: new user starts switched off');
  assert.deepEqual(store.data.knownUsers, [1, 2, 3, 4]);
});

test('formatEpisodes collapses consecutive episodes', () => {
  assert.equal(formatEpisodes(['S01E01', 'S01E02', 'S01E03', 'S01E05', 'S02E01']), 'S01E01–S01E03, S01E05, S02E01');
});

test('renderDigest escapes titles and supports Hebrew', () => {
  const msg = renderDigest({
    user: { displayName: 'Dana' },
    items: [{ kind: 'movie', title: '<b>Film</b>', url: 'http://x/movie/1' }],
    lang: 'he',
    appTitle: 'Seerr',
  });
  assert.match(msg.html, /dir="rtl"/);
  assert.match(msg.html, /&lt;b&gt;Film/);
  assert.match(msg.subject, /זמין עכשיו/);
});

test('Jellyfin requests use the MediaBrowser Authorization header', async () => {
  const { JellyfinClient } = await import('../src/mediaserver.js');
  let seen;
  const fetchImpl = async (url, opts) => {
    seen = opts.headers;
    return { ok: true, json: async () => ({ Items: [{ ParentIndexNumber: 1, IndexNumber: 2, LocationType: 'FileSystem' }] }) };
  };
  const jf = new JellyfinClient({ url: 'http://jf', apiKey: 'secret', fetchImpl });
  assert.deepEqual(await jf.getEpisodes('abc'), ['S01E02']);
  assert.match(seen.Authorization, /^MediaBrowser .*Token="secret"/);
  assert.equal(seen['X-Emby-Token'], undefined);
});

test('a Jellyfin username in the email field is not used as an address', async () => {
  const { db, run, sent, state } = setup();
  db.users[0].email = 'dana'; // what Seerr stores for a Jellyfin user with no email
  await run();
  db.episodes.jf20.push('S01E03');
  const summary = await run();
  assert.equal(sent.length, 0);
  assert.equal(summary.errors.length, 0, 'no failed send attempts');
  assert.equal(state.data.users[1], undefined);
});

test('adding an email starts a baseline, then emails go to it', async () => {
  const { db, run, sent } = setup();
  db.users[0].email = '';
  await run();
  db.users[0].email = 'dana@example.com';
  await run(); // baseline: no flood of already-available items
  assert.equal(sent.length, 0);
  db.episodes.jf20.push('S01E03');
  await run();
  assert.equal(sent[0].user.email, 'dana@example.com');
});

test('a changed email is used on the next check', async () => {
  const { db, run, sent } = setup();
  await run();
  db.users[0].email = 'dana.new@example.com';
  db.episodes.jf20.push('S01E03');
  await run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].user.email, 'dana.new@example.com');
  assert.deepEqual(sent[0].items[0].added, ['S01E03'], 'history is kept, only the new episode is sent');
});

test('unsubscribe tokens are tied to one user and cannot be forged', async () => {
  const { unsubscribeToken, readUnsubscribeToken } = await import('../src/auth.js');
  const t = unsubscribeToken('s3cret', 7);
  assert.equal(readUnsubscribeToken('s3cret', t), 7);
  assert.equal(readUnsubscribeToken('s3cret', t.replace(/^7-/, '8-')), null, 'changing the id breaks it');
  assert.equal(readUnsubscribeToken('other', t), null, 'another secret breaks it');
  assert.equal(readUnsubscribeToken('s3cret', 'garbage'), null);
});

test('digest has an unsubscribe link only when a public address is set', () => {
  const base = { user: { displayName: 'Dana' }, items: [{ kind: 'movie', title: 'Film', url: 'http://x' }], lang: 'en', appTitle: 'Seerr' };
  assert.doesNotMatch(renderDigest(base).html, /unsubscribe/i);
  const msg = renderDigest({ ...base, unsubscribeUrl: 'https://n.example/unsubscribe/1-abc' });
  assert.match(msg.html, /href="https:\/\/n\.example\/unsubscribe\/1-abc"/);
  assert.match(msg.text, /Unsubscribe from these emails: https:\/\/n\.example\/unsubscribe\/1-abc/);
});

test('a movie the user requested is left to Seerr when Seerr emails them', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = true;
  db.movies[10].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [] }];
  await run();
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent.length, 0, "Seerr's own email covers it");
});

test('a requested movie is still sent when Seerr does not email the user', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = false;
  db.movies[10].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [] }];
  await run();
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent[0].items[0].kind, 'movie');
});

test('someone else requesting the movie does not stop the email', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = true;
  db.movies[10].mediaInfo.requests = [{ status: 2, requestedBy: { id: 99 }, seasons: [] }];
  await run();
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent.length, 1);
});

test('episodes completing a season the user requested are left to Seerr', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = true;
  db.tv[20].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [{ seasonNumber: 1 }] }];
  await run();
  db.episodes.jf20.push('S01E03', 'S02E01');
  db.tv[20].mediaInfo.seasons = [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 4 }];
  await run();
  assert.deepEqual(sent[0].items[0].added, ['S02E01'], 'only the unrequested season is in our email');
});

test('switching the skip setting off sends everything', async () => {
  const { db, run, sent, settings } = setup();
  settings.skipSeerrDuplicates = false;
  db.seerrEmails = true;
  db.movies[10].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [] }];
  await run();
  db.movies[10].mediaInfo.status = 5;
  await run();
  assert.equal(sent.length, 1);
});

test('a request that includes an unaired season is not complete, so nothing is skipped', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = true;
  // Requested seasons 1 and 2; season 2 hasn't aired yet.
  db.tv[20].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }];
  await run();
  db.episodes.jf20.push('S01E03'); // last episode of season 1
  db.tv[20].mediaInfo.seasons = [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 1 }];
  await run();
  assert.deepEqual(sent[0].items[0].added, ['S01E03'], 'Seerr will not email yet, so we do');

  // Season 2 airs and completes: now the whole request is available and Seerr emails.
  db.episodes.jf20.push('S02E01', 'S02E02');
  db.tv[20].mediaInfo.seasons = [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 5 }];
  await run();
  assert.equal(sent.length, 1, "the request is complete, Seerr's email covers it");
});

test('episodes of a still-airing requested season are emailed', async () => {
  const { db, run, sent } = setup();
  db.seerrEmails = true;
  db.tv[20].mediaInfo.requests = [{ status: 2, requestedBy: { id: 1 }, seasons: [{ seasonNumber: 1 }] }];
  await run();
  db.episodes.jf20.push('S01E03');
  db.tv[20].mediaInfo.seasons = [{ seasonNumber: 1, status: 4 }]; // partially available
  await run();
  assert.deepEqual(sent[0].items[0].added, ['S01E03']);
});
