import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildDeck, parseOutline } from '@tobos/deck';
import { directoryTree } from '@tobos/deck/node';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('Tobos standard', () => {
  it('builds as a deck, its scenes showing off its master, under its own rules', async () => {
    const build = await buildDeck(directoryTree(root));
    expect(build.problems).toEqual([]);
    // Its outline, which the server holds as it is here (start-from.ts), places every scene.
    const { outline, problems } = parseOutline(readFileSync(`${root}/outline.json`, 'utf8'));
    expect(problems).toEqual([]);
    expect(outline!.chapters!.map((c) => c.title)).toEqual([
      'Layouts',
      'Components',
      'Foundations',
    ]);
    expect(outline!.chapters!.flatMap((c) => c.scenes.map((s) => s.id)).sort()).toEqual(
      Object.keys(build.manifest!.scenes).sort(),
    );
    expect(build.manifest!.styles).toHaveLength(1);
    expect(JSON.parse(readFileSync(`${root}/master/master.json`, 'utf8'))).toEqual({
      rules: { minFontSize: 28, layoutRoot: true },
    });
  });

  it('ships every font with its licence', () => {
    const media = Object.keys(JSON.parse(readFileSync(`${root}/media.json`, 'utf8')));
    const fonts = media.filter((name) => name.endsWith('.woff2'));
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      const family = /fonts\/(.+)-latin/.exec(font)![1];
      expect(media, font).toContain(`master/fonts/OFL-${family}.txt`);
    }
  });
});
