import type {
  DeckJson,
  MediaJson,
  Outline,
  OutlineChapter,
  OutlineScene,
  Problem,
} from './types.ts';

/** An ID of a scene, a chapter or a beat: lowercase letters, digits and dashes, from a letter. */
export const ID = /^[a-z][a-z0-9-]*$/;

/** A new chapter's id: six random letters and digits (`k7gh02`), so no rename leaves it stale. */
export function chapterId(taken: (id: string) => boolean): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const chars = `${letters}0123456789`;
  for (;;) {
    const random = crypto.getRandomValues(new Uint8Array(6));
    const id = [...random]
      .map((byte, i) => (i === 0 ? letters : chars)[byte % (i === 0 ? 26 : 36)])
      .join('');
    if (!taken(id)) return id;
  }
}

/** The id of the chapter a deck with no chapters keeps its scenes in: empty, as no chapter's is. */
export const NO_CHAPTER = '';

/** An outline's chapters, a deck with none as its one chapter with no id (NO_CHAPTER). */
export function chaptersOf<C extends OutlineChapter>(outline: {
  title?: string;
  chapters?: C[];
  scenes?: OutlineScene[];
}): C[] {
  if (outline.chapters?.length) return outline.chapters;
  return [{ id: NO_CHAPTER, title: '', scenes: outline.scenes ?? [] } as unknown as C];
}

export const chapterless = (chapters: { id: string }[]) =>
  chapters.length === 0 || (chapters.length === 1 && chapters[0]!.id === NO_CHAPTER);

/** An outline from its title and chapters, as chaptersOf has them: `scenes` for a deck with none. */
export function outlineFrom(title: string, chapters: OutlineChapter[]): Outline {
  if (chapterless(chapters)) return { title, scenes: chapters[0]?.scenes ?? [] };
  return { title, chapters };
}

const FILE = 'deck.json';
const PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/** Packages the runtime provides: one copy, shared by the engine and the deck. */
const PROVIDED = new Set(['svelte', 'gsap']);
/** The most packages a deck may list, each fetched on its own: far more than any deck has. */
const DEPENDENCIES_MAX = 100;
/** The most scenes a deck's outline places: a bound on what its shared PDF prints. */
export const SCENES_MAX = 500;
/** The longest title, of the deck, a chapter or a scene: they show in lists, tabs and file names. */
export const TITLE_MAX = 200;

/**
 * A map from names a deck chooses (media files, packages) with nothing inherited: `constructor`
 * or `__proto__` is a name like any other, never a lookup that finds Object's own.
 */
const own = <T>(entries: [string, T][]): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

function problem(message: string): Problem {
  return { file: FILE, rule: 'deck-json', message, severity: 'error' };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parse and validate deck.json: the deck's packages. Returns the deck only if it is valid. */
export function parseDeckJson(text: string | undefined): {
  deck?: DeckJson;
  problems: Problem[];
  /** The scenes deck.json's chapters list, while it has them (outlineInDeckJson). */
  listed?: Set<string>;
} {
  if (text === undefined) return { problems: [problem('deck.json is missing.')] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { problems: [problem(`deck.json is not valid JSON: ${(error as Error).message}`)] };
  }
  const problems: Problem[] = [];
  if (!isObject(raw)) return { problems: [problem('deck.json must be an object.')] };

  if (raw.dependencies !== undefined) {
    if (!isObject(raw.dependencies)) problems.push(problem('"dependencies" must be an object.'));
    else if (Object.keys(raw.dependencies).length > DEPENDENCIES_MAX)
      problems.push(
        problem(
          `"dependencies" lists ${Object.keys(raw.dependencies).length} packages; at most ${DEPENDENCIES_MAX}. List only those the deck imports: npm brings what they need.`,
        ),
      );
    else
      for (const [name, version] of Object.entries(raw.dependencies)) {
        if (!PACKAGE.test(name) || name.startsWith('@deck/') || name.startsWith('@tobos/'))
          problems.push(problem(`"${name}" is not a package name a deck can depend on.`));
        else if (PROVIDED.has(name))
          problems.push(
            problem(`"${name}" comes with Tobos: import it without listing it in "dependencies".`),
          );
        if (typeof version !== 'string' || !EXACT_VERSION.test(version))
          problems.push(problem(`"${name}" needs an exact version, like "7.9.0".`));
      }
  }

  if (problems.length > 0) return { problems };
  // The outline, from before it moved to Tobos: read by nothing, and taken out by Tobos.
  let listed: Set<string> | undefined;
  if (raw.title !== undefined || raw.chapters !== undefined) {
    problems.push({ ...problem(OUTLINE_MOVED), severity: 'warning' });
    listed = new Set(
      (Array.isArray(raw.chapters) ? raw.chapters : []).flatMap((chapter: unknown) =>
        isObject(chapter) && Array.isArray(chapter.scenes)
          ? chapter.scenes.flatMap((scene: unknown) =>
              isObject(scene) && typeof scene.id === 'string' ? [scene.id] : [],
            )
          : [],
      ),
    );
  }
  // What Tobos reads, and nothing else: keys it doesn't know stay in the file.
  const deck: DeckJson = {};
  if (raw.dependencies !== undefined)
    deck.dependencies = own(Object.entries(raw.dependencies as Record<string, string>));
  return { deck, problems, ...(listed ? { listed } : {}) };
}

const OUTLINE_MOVED =
  'deck.json\'s "title" and "chapters" are read by nothing now: the outline moved to Tobos. `tobos outline` shows and changes it, and .tobos/FORMAT.md explains it. Tobos takes them out of deck.json.';

export const OUTLINE_IN_DECK_JSON =
  'deck.json has no outline any more: it moved to Tobos, and a "title" or "chapters" there would be read by nothing. `tobos outline` shows and changes it (`write`’s `outline` in a chat), and .tobos/FORMAT.md explains it.';

/** The outline deck.json's text has in it, as it had before the outline moved to Tobos, if any. */
export function outlineInDeckJson(text: string | undefined): string | undefined {
  try {
    const raw: unknown = JSON.parse(text ?? '');
    if (!isObject(raw) || (raw.title === undefined && raw.chapters === undefined)) return undefined;
    return JSON.stringify([raw.title ?? null, raw.chapters ?? null]);
  } catch {
    return undefined;
  }
}

/** `outline.json`, as Tobos's own decks keep their outline in the codebase. */
export const parseOutline = (text: string) => JSON.parse(text) as Outline;

export function titleRefusal(title: unknown, where = 'A title'): string | undefined {
  if (typeof title !== 'string' || title.trim() === '')
    return `${where} must be a non-empty string.`;
  if (title.trim().length > TITLE_MAX)
    return `${where} is ${title.trim().length} characters; at most ${TITLE_MAX}.`;
  // A line break in it would fake a line of what lists it, such as `tobos ls`.
  if (/[\p{Cc}\u2028\u2029]/u.test(title.trim()))
    return `${where} can’t hold a control character, such as a line break or a tab.`;
  return undefined;
}

export const AT_LEAST_ONE_SHOWN =
  'At least one scene has to show: one that shows can’t be hidden or taken out while it is the last.';

/** Parse media.json. A missing file means no media. */
export function parseMediaJson(text: string | undefined): {
  media: MediaJson;
  problems: Problem[];
} {
  if (text === undefined) return { media: own([]), problems: [] };
  const bad = (message: string) => ({
    media: own<MediaJson[string]>([]),
    problems: [{ file: 'media.json', rule: 'media-json', message, severity: 'error' as const }],
  });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return bad(`media.json is not valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(raw)) return bad('media.json must be an object.');
  for (const [name, entry] of Object.entries(raw)) {
    if (
      !isObject(entry) ||
      typeof entry.hash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(entry.hash) ||
      typeof entry.size !== 'number' ||
      typeof entry.type !== 'string'
    )
      return bad(`media.json entry "${name}" needs a sha256 "hash", a "size" and a "type".`);
  }
  return { media: own(Object.entries(raw as MediaJson)), problems: [] };
}

/** media.json as Tobos writes it: by name, two spaces, a line at the end. */
export function formatMediaJson(media: MediaJson): string {
  const sorted = Object.entries(media).sort(([a], [b]) => a.localeCompare(b));
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`;
}
