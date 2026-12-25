import { describe, expect, it } from 'vitest';
import {
  buildScenes,
  chaptersOf,
  currentBuild,
  joinOutline,
  legacyOutline,
  mediaInUse,
  NO_CHAPTER,
  outlineFrom,
  type Build,
  type LegacyBuild,
  type Outline,
} from '../src/index.ts';

const scene = (id: string) => ({ beats: ['a'], module: `@deck/scenes/${id}.svelte` });
const build: Build = {
  format: 2,
  scenes: { intro: scene('intro'), backup: scene('backup'), draft: scene('draft') },
  imports: {},
  media: {},
  dependencies: {},
  packages: {},
  uses: { modules: {}, styles: [] },
};
const outline: Outline = {
  title: 'Lecture',
  chapters: [
    {
      id: 'opening',
      title: 'Opening',
      scenes: [
        { id: 'intro', title: 'Intro' },
        { id: 'gone', title: 'A scene whose file went' },
      ],
    },
    { id: 'later', title: 'Later', scenes: [{ id: 'backup', title: 'Backup', hidden: true }] },
    { id: 'empty', title: 'Nothing yet', scenes: [] },
  ],
};

describe('joinOutline', () => {
  it('reads the outline’s order, titles and hidden scenes onto the build’s scenes', () => {
    const manifest = joinOutline(build, outline);
    expect(manifest.title).toBe('Lecture');
    expect(manifest).not.toHaveProperty('scenes');
    expect(manifest.chapters).toEqual([
      {
        id: 'opening',
        title: 'Opening',
        scenes: [{ id: 'intro', title: 'Intro', ...scene('intro') }],
      },
      {
        id: 'later',
        title: 'Later',
        scenes: [{ id: 'backup', title: 'Backup', hidden: true, ...scene('backup') }],
      },
    ]);
  });

  it('reads a build stored before the outline left deck.json, which listed its scenes', () => {
    const legacy: LegacyBuild = {
      ...build,
      title: 'Old',
      chapters: [
        { id: 'c', title: 'C', scenes: [{ id: 'intro', title: 'Old intro', ...scene('intro') }] },
      ],
    };
    delete (legacy as Partial<Build>).scenes;
    expect(buildScenes(legacy)).toEqual({ intro: scene('intro') });
    expect(legacyOutline(legacy)).toEqual({
      title: 'Old',
      chapters: [{ id: 'c', title: 'C', scenes: [{ id: 'intro', title: 'Old intro' }] }],
    });
    const joined = joinOutline(legacy, outline);
    expect(joined.title).toBe('Lecture');
    expect(joined.chapters.flatMap((c) => c.scenes.map((s) => s.title))).toEqual(['Intro']);
    expect(mediaInUse(legacy)).toEqual({});
    // Stored again as a build of now: its scenes, no outline of its own to fill a deck's from.
    const current = currentBuild(legacy);
    expect(current).not.toHaveProperty('chapters');
    expect(current).not.toHaveProperty('title');
    expect(current.scenes).toEqual({ intro: scene('intro') });
    expect(currentBuild(build)).toBe(build);
  });
});

describe('a deck with no chapters', () => {
  const flat = [{ id: 'a', title: 'A' }];

  it('is one chapter with no id inside Tobos, and `scenes` in the outline’s JSON', () => {
    expect(chaptersOf({ title: 'T', scenes: flat })).toEqual([
      { id: NO_CHAPTER, title: '', scenes: flat },
    ]);
    expect(chaptersOf({ title: 'T', chapters: [] })).toEqual([
      { id: NO_CHAPTER, title: '', scenes: [] },
    ]);
    expect(chaptersOf(outline)).toBe(outline.chapters);
    expect(outlineFrom('T', [{ id: NO_CHAPTER, title: '', scenes: flat }])).toEqual({
      title: 'T',
      scenes: flat,
    });
    expect(outlineFrom('T', [])).toEqual({ title: 'T', scenes: [] });
    expect(outlineFrom('T', outline.chapters)).toEqual({ title: 'T', chapters: outline.chapters });
  });
});
