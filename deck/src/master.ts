import { masterDependencies } from './build.ts';
import { parseDeckJson, parseMediaJson } from './deck-json.ts';
import { readText } from './tree.ts';
import type { DeckTree, MediaJson } from './types.ts';

export interface Master {
  files: Record<string, Uint8Array>;
  /** The media under media/master/ (its fonts, a logo), as media.json entries. */
  media: MediaJson;
  dependencies: Record<string, string>;
}

/** `imported` finds the packages it imports, by compiling it: asked only of a deck that lists any. */
export async function masterOf(
  tree: DeckTree,
  imported: (tree: DeckTree) => Promise<Record<string, string>> = masterDependencies,
): Promise<Master> {
  const files: Record<string, Uint8Array> = {};
  for (const path of tree.files()) if (path.startsWith('master/')) files[path] = tree.read(path)!;
  const { media: all } = parseMediaJson(readText(tree, 'media.json'));
  const media = Object.fromEntries(
    Object.entries(all).filter(([name]) => name.startsWith('master/')),
  );
  const listed = parseDeckJson(readText(tree, 'deck.json')).deck?.dependencies ?? {};
  const dependencies = Object.keys(listed).length > 0 ? await imported(tree) : {};
  return { files, media, dependencies };
}
