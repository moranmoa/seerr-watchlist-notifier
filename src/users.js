/**
 * True for a real email address. Seerr fills the email field with the
 * Jellyfin username when a Jellyfin user has no address, so that's skipped.
 */
export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

/**
 * Records users that appeared in Seerr since the last look. With "add new
 * users automatically" off, a new user starts with notifications switched off.
 * The first time this runs, every existing user is just recorded as known.
 */
export function applyNewUsers(settings, users) {
  const s = settings.data;
  const ids = users.map((u) => u.id);
  if (!Array.isArray(s.knownUsers)) {
    settings.update({ knownUsers: ids });
    return [];
  }
  const known = new Set(s.knownUsers);
  const fresh = ids.filter((id) => !known.has(id));
  if (!fresh.length) return [];
  settings.update({
    knownUsers: [...known, ...fresh],
    disabledUsers: s.autoAddNewUsers ? s.disabledUsers : [...new Set([...s.disabledUsers, ...fresh])],
  });
  return fresh;
}
