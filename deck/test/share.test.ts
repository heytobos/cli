import { describe, expect, it } from 'vitest';
import {
  mediaInUse,
  scenePlays,
  servesModule,
  sharedManifest,
  type Manifest,
} from '../src/index.ts';

const manifest: Manifest = {
  format: 1,
  title: 'Lecture',
  chapters: [
    {
      id: 'one',
      title: 'One',
      scenes: [
        {
          id: 'title',
          title: 'Title',
          beats: ['title'],
          module: '@deck/scenes/title.svelte',
        },
        {
          id: 'poll',
          title: 'Poll',
          beats: ['ask', 'result'],
          module: '@deck/scenes/poll.svelte',
          activity: {
            id: 'used-llm-api',
            kind: 'choice',
            prompt: 'Have you called an LLM API yourself?',
            options: ['Never', 'Regularly'],
            reveals: 'result',
          },
        },
      ],
    },
    {
      id: 'two',
      title: 'Two',
      scenes: [
        {
          id: 'wishes',
          title: 'Wishes',
          beats: ['ask'],
          module: '@deck/scenes/wishes.svelte',
          activity: { id: 'course-wishes', kind: 'text', fields: [{ id: 'a', label: 'A' }] },
        },
        {
          id: 'backup',
          title: 'Backup',
          hidden: true,
          beats: ['table'],
          module: '@deck/scenes/backup.svelte',
        },
      ],
    },
  ],
  imports: {
    '@deck/scenes/title.svelte': 'm/0123456789abcdef0123.js',
    '@deck/scenes/poll.svelte': 'm/1111111111aaaaaaaaaa.js',
    '@deck/scenes/wishes.svelte': 'm/2222222222bbbbbbbbbb.js',
    '@deck/lib/chart.ts': 'm/3333333333cccccccccc.js',
    '@deck/scenes/backup.svelte': 'm/aaaaaaaaaa0000000000.js',
  },
  styles: ['m/4444444444dddddddddd.css'],
  media: {},
  dependencies: {},
  packages: {},
  uses: {
    modules: {
      '@deck/scenes/title.svelte': { imports: ['@deck/lib/chart.ts'] },
      '@deck/scenes/poll.svelte': {},
      '@deck/scenes/wishes.svelte': {},
      '@deck/lib/chart.ts': {},
    },
    styles: [],
  },
};

describe('sharedManifest', () => {
  const shared = sharedManifest(manifest);

  it('leaves out the scenes with an activity or hidden, and chapters with nothing left', () => {
    expect(shared.chapters.map((c) => c.scenes.map((s) => s.id))).toEqual([['title']]);
  });
});

describe('sharedManifest, with what each module uses', () => {
  const entry = (hash: string) => ({ hash: hash.repeat(64), size: 1000, type: 'image/png' });
  const recorded: Manifest = {
    ...manifest,
    imports: {
      '@deck/data/answers.json': 'm/5555555555eeeeeeeeee.js',
      '@deck/lib/Chart.svelte': 'm/3333333333cccccccccc.js',
      '@deck/lib/unused.ts': 'm/6666666666ffffffffff.js',
      '@deck/master/index.ts': 'm/7777777777aaaaaaaaaa.js',
      '@deck/scenes/draft.svelte': 'm/8888888888bbbbbbbbbb.js',
      '@deck/scenes/poll.svelte': 'm/1111111111aaaaaaaaaa.js',
      '@deck/scenes/poll/Reveal.svelte': 'm/9999999999cccccccccc.js',
      '@deck/scenes/title.svelte': 'm/0123456789abcdef0123.js',
      '@deck/scenes/wishes.svelte': 'm/2222222222bbbbbbbbbb.js',
      d3: 'p/0123456789abcdef/d3.js',
    },
    media: {
      'cover.png': entry('a'),
      'chart/a.png': entry('b'),
      'chart/b.png': entry('c'),
      'quiz/answer.png': entry('d'),
      'quiz/reveal.png': entry('e'),
      'old/deleted.png': entry('f'),
      'draft.png': entry('0'),
      'master/fonts/a.woff2': entry('1'),
      'master/logo.svg': entry('2'),
    },
    uses: {
      modules: {
        '@deck/data/answers.json': {},
        '@deck/lib/Chart.svelte': { patterns: ['chart/*.png'] },
        '@deck/lib/unused.ts': {},
        '@deck/master/index.ts': { media: ['master/logo.svg'] },
        '@deck/scenes/draft.svelte': { media: ['draft.png'] },
        '@deck/scenes/poll.svelte': {
          imports: ['@deck/lib/Chart.svelte', '@deck/scenes/poll/Reveal.svelte'],
          media: ['quiz/answer.png'],
        },
        '@deck/scenes/poll/Reveal.svelte': {
          imports: ['@deck/data/answers.json'],
          patterns: ['quiz/*.png'],
        },
        '@deck/scenes/title.svelte': {
          imports: ['@deck/lib/Chart.svelte', '@deck/master/index.ts'],
          media: ['cover.png'],
        },
        '@deck/scenes/wishes.svelte': { imports: ['@deck/master/index.ts'] },
      },
      styles: ['master/fonts/a.woff2'],
    },
  };
  const shared = sharedManifest(recorded);

  it('gives the modules the scenes it shows reach, and the packages, and no other', () => {
    expect(Object.keys(shared.imports)).toEqual([
      '@deck/lib/Chart.svelte',
      '@deck/master/index.ts',
      '@deck/scenes/title.svelte',
      'd3',
    ]);
  });

  it('gives the media the scenes it shows use, and the stylesheet’s, and no other', () => {
    expect(Object.keys(shared.media).sort()).toEqual([
      'chart/a.png',
      'chart/b.png',
      'cover.png',
      'master/fonts/a.woff2',
      'master/logo.svg',
    ]);
    expect(shared.media['cover.png']).toEqual(recorded.media['cover.png']);
  });

  it('says nothing of what the scenes it leaves out use', () => {
    expect(shared).not.toHaveProperty('uses');
    expect(JSON.stringify(shared)).not.toMatch(/quiz|Reveal|draft|deleted|unused|answers/);
    expect(servesModule(shared, 'm/9999999999cccccccccc.js')).toBe(false);
    expect(servesModule(shared, 'm/8888888888bbbbbbbbbb.js')).toBe(false);
    expect(servesModule(shared, 'm/3333333333cccccccccc.js')).toBe(true);
  });

  it('leaves out what it has no record of, rather than giving more', () => {
    const { modules } = recorded.uses;
    const unrecorded = sharedManifest({
      ...recorded,
      uses: { modules: { ...modules, '@deck/scenes/title.svelte': {} }, styles: [] },
    });
    expect(Object.keys(unrecorded.imports)).toEqual(['@deck/scenes/title.svelte', 'd3']);
    expect(unrecorded.media).toEqual({});
  });

  it("matches a pattern as its format wrote it: media()'s `*` across folders, a glob's within one", () => {
    const deeper = { ...recorded, media: { ...recorded.media, 'chart/old/c.png': entry('3') } };
    expect(Object.keys(sharedManifest(deeper).media)).toContain('chart/old/c.png');
    const globbed = Object.keys(sharedManifest({ ...deeper, format: 2 }).media);
    expect(globbed).toContain('chart/a.png');
    expect(globbed).not.toContain('chart/old/c.png');
    expect(Object.keys(mediaInUse({ ...deeper, format: 2 }))).not.toContain('chart/old/c.png');
  });
});

describe('mediaInUse', () => {
  const entry = (hash: string) => ({ hash: hash.repeat(64), size: 1000, type: 'image/png' });
  const recorded: Manifest = {
    ...manifest,
    media: {
      'cover.png': entry('a'),
      'chart/a.png': entry('b'),
      'quiz/answer.png': entry('c'),
      'quiz/reveal.png': entry('d'),
      'old/deleted.png': entry('e'),
      'draft.png': entry('f'),
      'brand.png': entry('0'),
      'master/fonts/a.woff2': entry('1'),
      'master/fonts/LICENSE.txt': entry('2'),
    },
    uses: {
      modules: {
        '@deck/lib/Chart.svelte': { patterns: ['chart/*.png'] },
        '@deck/master/Brand.svelte': { media: ['brand.png'] },
        '@deck/scenes/draft.svelte': { media: ['draft.png'] },
        '@deck/scenes/poll.svelte': {
          imports: ['@deck/scenes/poll/Reveal.svelte'],
          media: ['quiz/answer.png'],
        },
        '@deck/scenes/poll/Reveal.svelte': { patterns: ['quiz/*.png'] },
        '@deck/scenes/title.svelte': {
          imports: ['@deck/lib/Chart.svelte'],
          media: ['cover.png'],
        },
      },
      styles: ['master/fonts/a.woff2'],
    },
  };

  it("is what deck.json's scenes reach, polls too, the master's and tokens.css's", () => {
    expect(Object.keys(mediaInUse(recorded)).sort()).toEqual([
      'brand.png',
      'chart/a.png',
      'cover.png',
      'master/fonts/LICENSE.txt',
      'master/fonts/a.woff2',
      'quiz/answer.png',
      'quiz/reveal.png',
    ]);
    expect(mediaInUse(recorded)['cover.png']).toEqual(recorded.media['cover.png']);
  });
});

describe('scenePlays', () => {
  const of = (type: string) => ({ hash: 'a'.repeat(64), size: 1000, type });
  const deck: Manifest = {
    ...manifest,
    media: {
      'clip.mp4': of('video/mp4'),
      'bell.mp3': of('audio/mpeg'),
      'sounds/a.wav': of('audio/wav'),
      'cover.png': of('image/png'),
      'loop.webm': of('video/webm'),
    },
    uses: {
      modules: {
        '@deck/scenes/film.svelte': { imports: ['@deck/lib/Film.svelte'] },
        '@deck/lib/Film.svelte': { media: ['clip.mp4'] },
        '@deck/scenes/both.svelte': { media: ['clip.mp4'], patterns: ['sounds/*.wav'] },
        '@deck/scenes/still.svelte': { media: ['cover.png'] },
      },
      // What tokens.css links every scene has: no scene's mark.
      styles: ['loop.webm', 'bell.mp3'],
    },
  };

  it('is the video and sound a scene’s modules reach, a pattern’s too, not tokens.css’s', () => {
    const at = (name: string, sound?: true) => ({ module: `@deck/scenes/${name}.svelte`, sound });
    expect(scenePlays(deck, at('film'))).toEqual(['video']);
    expect(scenePlays(deck, at('both'))).toEqual(['video', 'audio']);
    expect(scenePlays(deck, at('still'))).toEqual([]);
    expect(scenePlays(deck, at('unknown'))).toEqual([]);
  });

  it('is a sound too where a video plays its own', () => {
    expect(scenePlays(deck, { module: '@deck/scenes/film.svelte', sound: true })).toEqual([
      'video',
      'audio',
    ]);
  });
});

describe('a deck whose patterns take too long to match', () => {
  const entry = { hash: 'a'.repeat(64), size: 1000, type: 'video/mp4' };
  const deckOf = (names: number, patterns: number, name: string, pattern: string): Manifest => ({
    ...manifest,
    format: 2,
    media: Object.fromEntries(
      Array.from({ length: names }, (_, i) => [`${name}${i}.mp4`, entry] as const),
    ),
    uses: {
      modules: {
        '@deck/scenes/title.svelte': {
          media: [`${name}0.mp4`],
          patterns: Array.from({ length: patterns }, (_, i) => `${pattern}${i}*.mp4`),
        },
      },
      styles: [],
    },
  });

  it('has only what it names loaded, and all of it checked and kept', () => {
    const absurd = deckOf(60, 60, 'a/'.repeat(490), `**/${'a/'.repeat(480)}`);
    for (const { media } of [sharedManifest(absurd), { media: mediaInUse(absurd) }]) {
      expect(media).toHaveProperty([`${'a/'.repeat(490)}0.mp4`]);
      expect(Object.keys(media).length).toBeLessThan(60);
    }
    expect(Object.keys(mediaInUse(absurd, true))).toHaveLength(60);
  });

  it('has its patterns read once, however many scenes a page asks about', () => {
    let read = 0;
    const deck = deckOf(3, 0, 'clip', '');
    deck.uses.modules['@deck/scenes/title.svelte'] = {
      get patterns() {
        read++;
        return ['*.mp4'];
      },
    };
    for (let i = 0; i < 100; i++)
      expect(scenePlays(deck, { module: '@deck/scenes/title.svelte' })).toEqual(['video']);
    // For what plays a video, and what plays a sound.
    expect(read).toBe(2);
  });

  // 60 characters a name, each pattern with ten files of its own.
  it.each([
    ['a folder for each', 'charts/chapter-#/quarterly-revenue-by-region-frame-', (p: string) => p],
    ['one folder', 'charts/quarterly-revenue-by-region-of-chapter-#-frame-', (p: string) => p],
    [
      'any folder',
      'charts/quarterly/revenue-by-region-of-chapter-#-frame-',
      (p: string) => p.replace('charts/quarterly', '**'),
    ],
    [
      'a part of a name',
      'charts/quarterly-revenue-by-region-of-chapter-#-frame-',
      (p: string) => p.replace('quarterly-revenue-by-region', '*'),
    ],
  ])('is none that people make: 2,000 files by 200 patterns, %s', (_, name, patternOf) => {
    const large = deckOf(0, 0, '', '');
    const at = (i: number) => name.replace('#', String(i % 200).padStart(3, '0'));
    large.media = Object.fromEntries(
      Array.from({ length: 2000 }, (_, i) => [`${at(i)}${i}.mp4`, entry]),
    );
    large.uses.modules['@deck/scenes/title.svelte'] = {
      patterns: Array.from({ length: 200 }, (_, i) => patternOf(`${at(i)}*.mp4`)),
    };
    expect(Object.keys(sharedManifest(large).media)).toHaveLength(2000);
  });
});
