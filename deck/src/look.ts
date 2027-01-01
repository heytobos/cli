/**
 * Where a deck's look came from: `theme.json`, which Tobos writes and no write may set. Its hashes
 * tell the deck's own changes from what it took, without the theme, so the record means the same
 * after the theme is gone.
 */
import { isObject } from './deck-json.ts';
import { sha256 } from './hash.ts';
import type { Master } from './master.ts';
import { readText } from './tree.ts';
import type { DeckTree } from './types.ts';

export const LOOK_FILE = 'theme.json';

export interface LookRecord {
  /** The id of the deck or theme its design came from. */
  theme: string;
  /** Its name when the design was taken. */
  name: string;
  /** Its version (`rev`) the design was taken at. */
  version: string;
  /** By path: `master/…` by its bytes' sha256, `media/master/…` by its hash in media.json. */
  files: Record<string, string>;
  /** Each package the master imported, by the version deck.json gave it. */
  packages: Record<string, string>;
  /** The master/ files a deck brought of another theme's, by hash: its design, which it keeps. */
  brought?: Record<string, string>;
}

/**
 * The record of a deck that follows `from`. With `deck`, its files as it comes to follow it, what it
 * brought too: each master/ file its record before has, or `taken`'s, not one its person wrote; none
 * if all are as in `master`, as it then has that design.
 */
export function lookRecordOf(
  master: Master,
  from: { theme: string; name: string; version: string },
  deck?: DeckTree,
  taken?: LookRecord,
): LookRecord {
  const files: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(master.files)) files[path] = sha256(bytes);
  for (const [name, entry] of Object.entries(master.media)) files[`media/${name}`] = entry.hash;
  const known = [deck && lookRecordIn(deck), taken].filter((r) => r !== undefined);
  const brought = (deck?.files() ?? [])
    .filter((path) => path.startsWith('master/'))
    .map((path): [string, string] => [path, sha256(deck!.read(path)!)])
    .filter(
      ([p, h]) => !known.length || known.some((r) => [r.files[p], r.brought?.[p]].includes(h)),
    );
  return {
    theme: from.theme,
    name: from.name,
    version: from.version,
    files: sorted(files),
    packages: sorted(master.dependencies),
    ...(brought.some(([p, h]) => files[p] !== h) && { brought: Object.fromEntries(brought) }),
  };
}

/** theme.json as Tobos writes it: two spaces, keys in order, a line at the end. */
export function formatLookRecord(record: LookRecord): string {
  const { theme, name, version, files, packages, brought } = record;
  return (
    JSON.stringify(
      { theme, name, version, files: sorted(files), packages: sorted(packages), brought },
      null,
      2,
    ) + '\n'
  );
}

/** A deck's record, if it has one Tobos could have written; undefined if not. */
export function lookRecordIn(tree: DeckTree): LookRecord | undefined {
  return parseLookRecord(readText(tree, LOOK_FILE));
}

/** theme.json's text read, or undefined for none, or one that isn't the record. */
export function parseLookRecord(text: string | undefined): LookRecord | undefined {
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(raw)) return undefined;
  const { theme, name, version, files, packages, brought } = raw;
  if (typeof theme !== 'string' || typeof name !== 'string' || typeof version !== 'string')
    return undefined;
  if (!isStrings(files) || !isStrings(packages)) return undefined;
  return { theme, name, version, files, packages, ...(isStrings(brought) && { brought }) };
}

const isStrings = (value: unknown): value is Record<string, string> =>
  isObject(value) && Object.values(value).every((v) => typeof v === 'string');

/** Entries by key, as a new object: a file may be called __proto__, so none is assigned. */
export function sorted(entries: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)));
}
