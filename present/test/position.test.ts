import { describe, expect, it } from 'vitest';
import { carry, parseHash, sceneStep, step, type Outline } from '../src/position.ts';

const outline: Outline = {
  scenes: [
    { id: 'title', beats: ['title'] },
    { id: 'question', beats: ['scan', 'ask', 'answer'] },
    { id: 'tokens', beats: ['text', 'ids'] },
  ],
};

describe('stepping', () => {
  it('crosses scene boundaries', () => {
    expect(step(outline, { scene: 0, beat: 0 }, 1)).toEqual({ scene: 1, beat: 0 });
    expect(step(outline, { scene: 1, beat: 0 }, -1)).toEqual({ scene: 0, beat: 0 });
    expect(step(outline, { scene: 1, beat: 2 }, 1)).toEqual({ scene: 2, beat: 0 });
  });
});

describe('stepping by scene', () => {
  it('goes to the start of the next scene or the previous one, from anywhere in this one', () => {
    expect(sceneStep(outline, { scene: 1, beat: 0 }, 1)).toEqual({ scene: 2, beat: 0 });
    expect(sceneStep(outline, { scene: 1, beat: 2 }, 1)).toEqual({ scene: 2, beat: 0 });
    expect(sceneStep(outline, { scene: 1, beat: 2 }, -1)).toEqual({ scene: 0, beat: 0 });
    expect(sceneStep(outline, { scene: 2, beat: 1 }, -1)).toEqual({ scene: 1, beat: 0 });
  });
});

describe('hashes', () => {
  it('read every form', () => {
    expect(parseHash(outline, '#question/ask')).toEqual({ scene: 1, beat: 1 });
    expect(parseHash(outline, '#question/2')).toEqual({ scene: 1, beat: 2 });
    expect(parseHash(outline, '#tokens')).toEqual({ scene: 2, beat: 0 });
  });
});

describe('carrying a position into a changed deck', () => {
  it('follows the beat by ID', () => {
    const changed: Outline = {
      scenes: [outline.scenes[1]!, { id: 'new', beats: ['a'] }, outline.scenes[2]!],
    };
    expect(carry(outline, changed, { scene: 2, beat: 1 })).toEqual({ scene: 2, beat: 1 });
    expect(carry(outline, changed, { scene: 1, beat: 2 })).toEqual({ scene: 0, beat: 2 });
  });
});
