import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildDeck, memoryTree } from '../src/index.ts';
import { directoryTree } from '../src/node.ts';

const format = readFileSync(new URL('../FORMAT.md', import.meta.url), 'utf8');
/** FORMAT.md's scenes that use the master: what an agent copies into a new deck first. */
const examples = [...format.matchAll(/^```svelte\n([\s\S]*?)^```$/gm)]
  .map((match) => match[1]!)
  .filter((example) => example.includes("from '../master/index.ts'"));

describe("FORMAT.md's scenes, on Tobos standard's master, which new decks start from", () => {
  const root = fileURLToPath(new URL('../../templates/tobos/', import.meta.url));
  const tree = directoryTree(root);

  it('build', async () => {
    expect(examples).toHaveLength(2);
    for (const example of examples) {
      const files = Object.fromEntries(tree.files().map((path) => [path, tree.read(path)!]));
      files['scenes/content.svelte'] = new TextEncoder().encode(example);
      expect((await buildDeck(memoryTree(files))).problems, example).toEqual([]);
    }
  });
});
