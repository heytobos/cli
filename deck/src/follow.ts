/**
 * Following a theme: a deck's design merged with a version of a theme, file by file, by the record
 * of where the deck's design came from (theme.json, look.ts). The deck's own changes always win, a
 * theme file it deleted included, which stays deleted:
 *
 * | The file                                                    | On follow                         |
 * | ----------------------------------------------------------- | --------------------------------- |
 * | unchanged since the theme version the deck has              | replaced                          |
 * | one of the deck's own changes, even if the theme changed it | kept                              |
 * | new in the theme, where the deck has its own file           | the deck's kept, and said so      |
 * | new in the theme                                            | added                             |
 * | gone from the theme, still used                             | kept, as the deck's own           |
 * | gone from the theme, unused                                 | removed                           |
 *
 * Pure: the server reads the files, judges what is still used (usedFromScenes) and saves.
 */
import { sha256 } from './hash.ts';
import { lookRecordOf, sorted, type LookRecord } from './look.ts';
import { matchBudget, matcherOf } from './media-pattern.ts';
import type { Master } from './master.ts';
import { packageName, resolvePath } from './tree.ts';
import type { MediaEntry, MediaJson } from './types.ts';

/** A deck's design as it is: its master's files, the master's media, and deck.json's packages. */
export interface DeckDesign {
  files: Record<string, Uint8Array>;
  /** media.json's entries under master/, by name (`master/logo.svg`). */
  media: MediaJson;
  /** deck.json's dependencies, all of them: the master's and the deck's own. */
  packages: Record<string, string>;
}

/** What following changes, and what it leaves the deck's own: null removes a file or an entry. */
export interface FollowPlan {
  files: Record<string, Uint8Array | null>;
  media: Record<string, MediaEntry | null>;
  packages: Record<string, string | null>;
  /** By key (`master/…`, `media/master/…`, `package:<name>`): the theme's, put in. */
  replaced: string[];
  added: string[];
  /** The deck's own changes, kept whatever the theme did with them, a deletion among them. */
  kept: string[];
  /** New in the theme where the deck has a file of its own, which it keeps. */
  clashes: string[];
  /** Gone from the theme and unchanged in the deck: removed, unless still used (`used`). */
  gone: string[];
  /** The deck's record from now on, with what it deleted and the theme dropped, so it stays deleted. */
  record: LookRecord;
}

const PACKAGE = 'package:';

/**
 * The deck's design merged with `theme`'s at version `to`, by the deck's record (with none, every
 * design file is its own). `used` says which files gone from the theme are still used, by key.
 */
export function planFollow(
  deck: DeckDesign,
  record: LookRecord | undefined,
  theme: Master,
  to: { theme: string; name: string; version: string },
  used: (key: string) => boolean = () => true,
): FollowPlan {
  const next = lookRecordOf(theme, to);
  const plan: FollowPlan = {
    files: {},
    media: {},
    packages: {},
    replaced: [],
    added: [],
    kept: [],
    clashes: [],
    gone: [],
    record: next,
  };
  const ours = new Map<string, string>();
  for (const [path, bytes] of Object.entries(deck.files)) ours.set(path, sha256(bytes));
  for (const [name, entry] of Object.entries(deck.media)) ours.set(`media/${name}`, entry.hash);
  for (const [name, version] of Object.entries(deck.packages))
    ours.set(`${PACKAGE}${name}`, version);
  const had = new Map<string, string>(Object.entries(record?.files ?? {}));
  for (const [name, version] of Object.entries(record?.packages ?? {}))
    had.set(`${PACKAGE}${name}`, version);
  const theirs = new Map<string, string>(Object.entries(next.files));
  for (const [name, version] of Object.entries(next.packages))
    theirs.set(`${PACKAGE}${name}`, version);

  /** The theme's file at `key` put in, or the deck's taken out (`null`). */
  const put = (key: string, take: boolean) => {
    if (key.startsWith(PACKAGE)) {
      const name = key.slice(PACKAGE.length);
      plan.packages[name] = take ? theme.dependencies[name]! : null;
    } else if (key.startsWith('media/')) {
      const name = key.slice('media/'.length);
      plan.media[name] = take ? theme.media[name]! : null;
    } else plan.files[key] = take ? theme.files[key]! : null;
  };

  for (const key of [...new Set([...ours.keys(), ...had.keys(), ...theirs.keys()])].sort()) {
    // A package neither the theme nor the record names is the deck's own, not design.
    if (key.startsWith(PACKAGE) && !had.has(key) && !theirs.has(key)) continue;
    const d = ours.get(key);
    const r = had.get(key);
    const t = theirs.get(key);
    if (d !== undefined && d === record?.brought?.[key]) {
      if (t !== d) plan.kept.push(key);
    } else if (d !== undefined && d === r) {
      if (t === undefined) {
        if (used(key)) plan.kept.push(key);
        else {
          plan.gone.push(key);
          put(key, false);
        }
      } else if (t !== d) {
        plan.replaced.push(key);
        put(key, true);
      }
    } else if (d !== undefined) {
      if (r === undefined && t !== undefined && t !== d) plan.clashes.push(key);
      else if (r !== undefined || t === undefined) plan.kept.push(key);
    } else if (r === undefined && t !== undefined) {
      plan.added.push(key);
      put(key, true);
    } else if (r !== undefined && t === undefined) {
      // Deleted by the deck, and gone from the theme: its record keeps it deleted.
      if (key.startsWith(PACKAGE)) next.packages[key.slice(PACKAGE.length)] = r;
      else next.files[key] = r;
    }
    // Deleted by the deck, and still the theme's: it stays deleted, as the record says.
    if (d === undefined && r !== undefined) plan.kept.push(key);
  }
  if (record?.brought) next.brought = record.brought;
  next.files = sorted(next.files);
  next.packages = sorted(next.packages);
  return plan;
}

const IMPORTS =
  /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
/**
 * What `import.meta.glob(…)` is given: a pattern, or a list of them, up to its options. A list never
 * closed is read to the text's end, once: many of them would each be read to it.
 */
const GLOBS =
  /\bimport\.meta\.glob\s*\(\s*(\[[^\]]*(?:\]|$)|'[^']*'|"[^"]*"|`[^`$]*(?:\$(?!\{)[^`$]*)*`)/g;
/** The strings in what a glob is given: a template string's without `${…}` in it. */
const STRINGS = /'([^']*)'|"([^"]*)"|`([^`$]*(?:\$(?!\{)[^`$]*)*)`/g;
/** Without quotes, a URL holds no `(`, so `url(url(…` isn't read again from each. */
const URLS = /url\(\s*(?:'([^']*)'|"([^"]*)"|([^'"()\s]+))\s*\)/g;
const CODE = /\.(svelte|ts|js|mjs|json)$/;

/**
 * Whether a deck's scenes use a design file, by key: one they reach through their imports from
 * `scenes/` (and tokens.css, which every page links), media they import, link or glob, a package
 * they import. Read from the text, not compiled: an import by a name made at run time isn't seen,
 * so a file reached only so is taken for unused.
 */
export function usedFromScenes(files: Map<string, Uint8Array>): (key: string) => boolean {
  return reachedFrom(
    files,
    [...files.keys()].filter(
      (path) => (path.startsWith('scenes/') && CODE.test(path)) || path === 'master/tokens.css',
    ),
  );
}

/**
 * The scenes, by id, whose look a change of `changed` (keys as FollowPlan has them) may change:
 * each that reaches one, and every one when tokens.css or what it imports or links changes. The
 * files are read once, for every change asked about.
 */
export function scenesReaching(files: Map<string, Uint8Array>): (changed: string[]) => string[] {
  const scenes = [...files.keys()].flatMap(
    (path) => /^scenes\/([^/]+)\.svelte$/.exec(path)?.[1] ?? [],
  );
  const linked = reachedFrom(files, ['master/tokens.css']);
  const named = namesFrom(
    files,
    scenes.map((id) => `scenes/${id}.svelte`),
  );
  const importers = new Map<string, string[]>();
  for (const [path, { next }] of named)
    for (const file of next) {
      if (!importers.has(file)) importers.set(file, []);
      importers.get(file)!.push(path);
    }
  const budget = matchBudget();
  return (changed) => {
    // A package's stylesheet, as tokens.css and all it imports or links, is on every page.
    if (changed.some((key) => key.startsWith('package:') || linked(key))) return scenes;
    const keys = new Set(changed);
    const media = changed.flatMap(mediaName);
    const matching = matcherOf(media, true, budget);
    const reaching = new Set<string>();
    for (const [path, names] of named)
      if (
        keys.has(path) ||
        [...names.keys].some((key) => keys.has(key)) ||
        // Past the budget, it may.
        (media.length > 0 && [...names.globs].some((glob) => matching(glob)?.length !== 0))
      )
        reaching.add(path);
    // Back to all that import them: a Set goes on to what is added on the way.
    for (const path of reaching) for (const by of importers.get(path) ?? []) reaching.add(by);
    return scenes.filter((id) => reaching.has(`scenes/${id}.svelte`));
  };
}

/** A URL's path, each part percent-decoded; a malformed escape or a `%2F` stays as written. */
function decodedPath(url: string): string {
  return url
    .split('/')
    .map((part) => {
      try {
        const decoded = decodeURIComponent(part);
        return decoded.includes('/') ? part : decoded;
      } catch {
        return part;
      }
    })
    .join('/');
}

/** Whether what `roots` reach through their imports and links has a key (usedFromScenes). */
function reachedFrom(files: Map<string, Uint8Array>, roots: string[]): (key: string) => boolean {
  const named = [...namesFrom(files, roots)];
  const used = new Set(named.flatMap(([path, { keys }]) => [path, ...keys]));
  const globs = [...new Set(named.flatMap(([, names]) => [...names.globs]))];
  const budget = matchBudget();
  return (key) => {
    const media = mediaName(key);
    if (used.has(key) || !media.length) return used.has(key);
    const matching = matcherOf(media, true, budget);
    // Past the budget, it may.
    return globs.some((glob) => matching(glob)?.length !== 0);
  };
}

const mediaName = (key: string) => (key.startsWith('media/') ? [key.slice('media/'.length)] : []);

/** What a file names: the deck's files it imports or links, other keys, and its globs over media. */
type Names = Record<'next' | 'keys' | 'globs', Set<string>>;

/** The files `roots` reach through their imports and links, themselves too, with what each names. */
function namesFrom(files: Map<string, Uint8Array>, roots: string[]): Map<string, Names> {
  const found = new Map<string, Names>();
  const paths = new Set(roots);
  for (const path of paths) {
    const [next, keys, globs] = [new Set<string>(), new Set<string>(), new Set<string>()];
    found.set(path, { next, keys, globs });
    const text = Buffer.from(files.get(path) ?? []).toString('utf8');
    for (const [, given] of path.endsWith('.css') ? [] : text.matchAll(GLOBS))
      for (const pattern of written(given!, STRINGS))
        if (pattern.startsWith('$media/')) globs.add(pattern.slice('$media/'.length));
    for (const link of path.endsWith('.css') ? written(text, URLS) : []) {
      // The browser asks without the fragment (`#iefix`); the server serves whatever the query.
      const url = link.replace(/[?#].*$/, '');
      // As written too: the build looks a stylesheet's media up by its name literally.
      for (const name of new Set([url, decodedPath(url)])) {
        const at = resolvePath(path, name);
        if (at) (at.endsWith('.css') && files.has(at) ? next : keys).add(at);
      }
    }
    for (const specifier of written(text, IMPORTS))
      if (specifier.startsWith('$media/')) keys.add(`media/${specifier.slice('$media/'.length)}`);
      else if (specifier.startsWith('.')) {
        const at = resolvePath(path, specifier);
        if (at && files.has(at)) next.add(at);
      } else keys.add(`${PACKAGE}${packageName(specifier)}`);
    for (const file of next) paths.add(file);
  }
  return found;
}

/** What `pattern` finds in a text, each once. */
const written = (text: string, pattern: RegExp) =>
  new Set(Array.from(text.matchAll(pattern), (m) => m[1] ?? m[2] ?? m[3] ?? ''));
