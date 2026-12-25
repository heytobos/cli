import { mediaMatching } from './media-pattern.ts';
import { buildScenes } from './outline.ts';
import { DECK_PREFIX } from './tree.ts';
import type {
  Build,
  BuildScene,
  Manifest,
  ManifestChapter,
  MediaJson,
  SharedManifest,
  Uses,
} from './types.ts';

const MASTER_PREFIX = `${DECK_PREFIX}master/`;

/**
 * A revision as a share link shows it outside the deck's account: without the scenes that have an
 * activity, since a share never opens a room, nor those the outline hides, nor a chapter left with
 * none. It gets only the modules and media the scenes it shows reach, and what tokens.css links: a
 * file the build didn't see a scene use shows as missing, never as more than the scenes.
 */
export function sharedManifest(manifest: Manifest): SharedManifest {
  const { uses, ...rest } = manifest;
  const chapters = manifest.chapters
    .map((chapter) => ({
      ...chapter,
      scenes: chapter.scenes.filter((scene) => !scene.activity && !scene.hidden),
    }))
    .filter((chapter) => chapter.scenes.length > 0);

  const { reached, media } = walk(
    manifest,
    uses,
    chapters.flatMap((c) => c.scenes.map((s) => s.module)),
  );
  return {
    ...rest,
    // The packages the server bundled stay: they are npm's, not the deck's.
    imports: Object.fromEntries(
      Object.entries(manifest.imports).filter(
        ([specifier]) => !specifier.startsWith(DECK_PREFIX) || reached.has(specifier),
      ),
    ),
    media: Object.fromEntries(Object.entries(manifest.media).filter(([name]) => media.has(name))),
    chapters,
  };
}

/**
 * The media a revision has in use, which must be on the server for it to be saved and counts toward
 * its account's fair use: what its scenes import, placed in the outline or not, polls' too; what
 * the master's modules import, and all of media/master/, its fonts' licences among them; and what
 * tokens.css links. A property of the build: the outline changing changes nothing in it.
 */
export function mediaInUse(
  manifest: Pick<Build, 'format' | 'media' | 'uses'> &
    ({ scenes: Record<string, BuildScene> } | { chapters: ManifestChapter[] }),
): MediaJson {
  const { uses } = manifest;
  const roots = [
    ...Object.values(buildScenes(manifest)).map((s) => s.module),
    ...Object.keys(uses.modules).filter((specifier) => specifier.startsWith(MASTER_PREFIX)),
  ];
  const { media } = walk(manifest, uses, roots);
  return Object.fromEntries(
    Object.entries(manifest.media).filter(
      ([name]) => media.has(name) || name.startsWith('master/'),
    ),
  );
}

/** What a scene plays: a video, a sound, both, or neither. */
export type Plays = ('video' | 'audio')[];

/**
 * What `scene` plays: a video, a sound, or both, by the type of the media its modules reach, and a
 * video's own sound as sound. What tokens.css links every scene has, so it marks none. A file
 * reached is one the scene may show, on a later step or not at all: the build sees imports, not
 * what renders.
 */
export function scenePlays(
  manifest: Pick<Build, 'format' | 'media' | 'uses'>,
  scene: Pick<BuildScene, 'module' | 'sound'>,
): Plays {
  const { media } = walk(manifest, manifest.uses, [scene.module], false);
  const types = [...media].map((name) =>
    Object.hasOwn(manifest.media, name) ? manifest.media[name]!.type : '',
  );
  return (['video', 'audio'] as const).filter(
    (kind) =>
      types.some((type) => type.startsWith(`${kind}/`)) || (kind === 'audio' && !!scene.sound),
  );
}

/**
 * The deck's modules `roots` reach through their imports, and the media.json names they and,
 * unless `styles` is false, tokens.css name, a pattern as every name it matches. A manifest of
 * format 1 has media()'s patterns, whose `*` matches `/` too; a later one its globs'.
 */
function walk(
  manifest: Pick<Manifest, 'format' | 'media'>,
  uses: Uses,
  roots: string[],
  styles = true,
): { reached: Set<string>; media: Set<string> } {
  const reached = new Set<string>();
  const media = new Set(styles ? uses.styles : []);
  const patterns = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const specifier = queue.pop()!;
    if (reached.has(specifier)) continue;
    reached.add(specifier);
    const used = Object.hasOwn(uses.modules, specifier) ? uses.modules[specifier] : undefined;
    queue.push(...(used?.imports ?? []));
    for (const name of used?.media ?? []) media.add(name);
    for (const pattern of used?.patterns ?? []) patterns.add(pattern);
  }
  const named = Object.keys(manifest.media).filter((name) => !media.has(name));
  for (const name of mediaMatching(named, patterns, manifest.format !== 1)) media.add(name);
  return { reached, media };
}

/** Whether this manifest's viewer may load a compiled module: only one its imports or styles name. */
export function servesModule(manifest: SharedManifest, path: string): boolean {
  return Object.values(manifest.imports).includes(path) || (manifest.styles ?? []).includes(path);
}
