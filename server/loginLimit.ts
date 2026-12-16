// Slows down password guessing. Tries are counted per address and username together, so one person's
// mistakes never lock out somebody else, even when everyone arrives through the same reverse proxy.

const WINDOW_MS = 15 * 60_000;
const PER_USER = 10;
/** Stops one address from trying a few passwords on very many usernames. */
const PER_ADDRESS = 100;

const tries = new Map<string, { count: number; until: number }>();
const userKey = (address: string, username: string) => `${address}|${username.toLowerCase()}`;

/** Counts a try before its password is checked, so many at once cannot slip through. False means: refuse it. */
export function allowLogin(address: string, username: string, now = Date.now()): boolean {
  for (const [key, t] of tries) if (t.until <= now) tries.delete(key);
  const limits = [
    [address, PER_ADDRESS],
    [userKey(address, username), PER_USER]
  ] as const;
  if (limits.some(([key, max]) => (tries.get(key)?.count ?? 0) >= max)) return false;
  for (const [key] of limits) {
    const t = tries.get(key);
    if (t) t.count++;
    else tries.set(key, { count: 1, until: now + WINDOW_MS });
  }
  return true;
}

/** A correct password clears that person's count. */
export function loginSucceeded(address: string, username: string) {
  tries.delete(userKey(address, username));
}
