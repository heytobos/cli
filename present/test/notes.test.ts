import { describe, expect, it } from 'vitest';
import { paragraphs } from '../src/viewer/notes.svelte.ts';

describe('paragraphs', () => {
  it('splits notes at each blank line, each with where it starts in them', () => {
    const text = '  Welcome everyone.\nThen a line.\n\n \n  Ask who has used one. \n';
    const found = paragraphs(text);
    expect(found).toEqual([
      { text: 'Welcome everyone.\nThen a line.', at: 2 },
      { text: 'Ask who has used one.', at: 38 },
    ]);
    for (const p of found) expect(text.slice(p.at, p.at + p.text.length)).toBe(p.text);
  });

  it('finds none in notes of spaces alone', () => {
    expect(paragraphs('')).toEqual([]);
    expect(paragraphs(' \n\n \n')).toEqual([]);
  });
});
