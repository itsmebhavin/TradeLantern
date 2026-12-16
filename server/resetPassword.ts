// Sets a new password for someone who forgot theirs. Run on the server: node dist/reset-password.js <username>

import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from './crypto';
import { env } from './env';

const MIN_LENGTH = 8;

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Asks each question in turn without showing what is typed. */
async function askHidden(questions: string[]): Promise<string[]> {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
  input.on('SIGINT', () => stop('\nCancelled. Nothing was changed.'));
  const lines = input[Symbol.asyncIterator]();
  const answers: string[] = [];
  for (const q of questions) {
    process.stdout.write(q);
    answers.push((await lines.next()).value ?? '');
    process.stdout.write('\n');
  }
  input.close();
  return answers;
}

if (!existsSync(env.dbPath)) stop(`No database in ${env.dataDir}. Set DATA_DIR to the app's data folder.`);
const { all, get, run, tx } = await import('./db');

const names = all<{ username: string }>('SELECT username FROM users ORDER BY username').map((u) => u.username);
const username = process.argv[2];
if (!username) stop(`Add the username whose password you want to reset. Users: ${names.join(', ') || 'none yet'}`);
const user = get<{ id: string; username: string }>('SELECT id, username FROM users WHERE username = ?', username);
if (!user) stop(`No user called ${username}. Users: ${names.join(', ') || 'none yet'}`);

const [password, again] = await askHidden([`New password for ${user.username} (typing stays hidden): `, 'Type it again: ']);
if (password.length < MIN_LENGTH) stop(`Use at least ${MIN_LENGTH} characters. Nothing was changed.`);
if (password !== again) stop('The two passwords are different. Nothing was changed.');

const hash = await hashPassword(password);
tx(() => {
  run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
  run('DELETE FROM sessions WHERE user_id = ?', user.id);
});
console.log(`Password changed. ${user.username} is signed out everywhere and can log in with the new one.`);
