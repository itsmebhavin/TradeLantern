import { beforeEach, expect, it, vi } from 'vitest';

const MINUTE = 60_000;
let limit: typeof import('../server/loginLimit');
const tryTimes = (n: number, address: string, username: string, now = 0) => Array.from({ length: n }, () => limit.allowLogin(address, username, now));

beforeEach(async () => {
  vi.resetModules();
  limit = await import('../server/loginLimit');
});

it('refuses the eleventh try, whatever the capitals, until 15 minutes have passed', () => {
  expect(tryTimes(10, 'a', 'sam')).not.toContain(false);
  expect(limit.allowLogin('a', 'SAM', 14 * MINUTE)).toBe(false);
  expect(limit.allowLogin('a', 'sam', 15 * MINUTE)).toBe(true);
});

it('does not block other people or other addresses', () => {
  tryTimes(11, 'a', 'sam');
  expect(limit.allowLogin('a', 'alex', 0)).toBe(true);
  expect(limit.allowLogin('b', 'sam', 0)).toBe(true);
});

it('starts over after a correct password', () => {
  tryTimes(9, 'a', 'sam');
  limit.loginSucceeded('a', 'sam');
  expect(tryTimes(10, 'a', 'sam')).not.toContain(false);
});

it('stops one address from working through many usernames', () => {
  for (let i = 0; i < 100; i++) expect(limit.allowLogin('a', `user${i}`, 0)).toBe(true);
  expect(limit.allowLogin('a', 'another', 0)).toBe(false);
});
