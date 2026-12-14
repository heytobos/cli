import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CliError } from './out.ts';

const DEFAULT_SERVER = 'https://app.tobos.ai';

interface Stored {
  server?: string;
  token?: string;
  email?: string;
  /** The code pending approval (RFC 8628): the next `tobos login` waits on it, asking no other. */
  device?: {
    server: string;
    /** What the CLI polls with, which only it knows. */
    deviceCode: string;
    /** What the person checks on the page, ABCD-EFGH. */
    userCode: string;
    url: string;
    interval: number;
    expires: string;
    /** The visit to tobos.ai that brought the person (`tobos login --ref`), sent with each poll. */
    ref?: string;
  };
}

const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'tobos');
const file = join(dir, 'config.json');

/**
 * What's stored: nothing before the first login; said, when the file isn't a JSON object; refused,
 * when it can't be read at all (a folder, another user's file).
 */
function read(): Stored {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') return {};
    throw new CliError(`Can't read ${file} (${code}): fix or remove it, then log in again.`);
  }
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    // below
  }
  if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) return stored;
  process.stderr.write(`${file} isn't a JSON object: \`tobos login\` writes it afresh.\n`);
  return {};
}

/**
 * Written to a file of its own, readable only by this user from the start, which then takes the
 * old one's place: a reader never sees half of it, or a token another user could read.
 */
function write(stored: Stored) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 });
  renameSync(next, file);
}

/**
 * What's stored, with `update`. Another server forgets what logs in to this one: its token and
 * address go, and a code pending for it, unless the update brings its own.
 */
export function save(update: Stored) {
  const stored = read();
  const elsewhere = update.server !== undefined && update.server !== stored.server;
  const kept = elsewhere ? { server: stored.server } : stored;
  write({ ...kept, ...update });
}

/** The server and token the file holds: a login's own, which TOBOS_SERVER and TOBOS_TOKEN aren't. */
export function storedLogin(): { server: string; token?: string } {
  const stored = read();
  return { server: (stored.server || DEFAULT_SERVER).replace(/\/$/, ''), token: stored.token };
}

export function forget() {
  write({ server: read().server });
}

/** TOBOS_SERVER and TOBOS_TOKEN win, so cloud sandboxes and CI need no config file. */
export function settings(): {
  server: string;
  token?: string;
  email?: string;
  device?: Stored['device'];
} {
  // With both in the environment, a file that can't be read doesn't matter.
  let stored: Stored = {};
  try {
    stored = read();
  } catch (error) {
    if (!process.env.TOBOS_SERVER || !process.env.TOBOS_TOKEN) throw error;
  }
  const server = (process.env.TOBOS_SERVER || stored.server || DEFAULT_SERVER).replace(/\/$/, '');
  // The file's token is the server's it was made by: TOBOS_SERVER naming another doesn't get it.
  const own = (stored.server || DEFAULT_SERVER).replace(/\/$/, '') === server;
  return {
    server,
    token: process.env.TOBOS_TOKEN || (own ? stored.token : undefined),
    email: own ? stored.email : undefined,
    device: stored.device,
  };
}
