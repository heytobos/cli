import { describe, expect, it } from 'vitest';
import { arrange, DEFAULT_LAYOUT, NOTES_ROOM } from '../src/viewer/layout.ts';

const screen = { width: 1400, height: 800, label: 30, notes: true };

describe("the presenter's view's layout", () => {
  it('fits the slide to the height the notes leave, and the column to the slide', () => {
    const { left, pane, fullSlide, next } = arrange(DEFAULT_LAYOUT, screen);
    expect(pane).toBeCloseTo(fullSlide);
    expect(pane).toBeLessThanOrEqual(800 - NOTES_ROOM);
    expect(left / 1400).toBeGreaterThanOrEqual(0.45 - 0.01);
    // Next fills the right column, Now's slide being wider than it.
    expect(next).toBeCloseTo(1400 - left - 18);
    expect(next).toBeLessThanOrEqual(Math.min(left, ((pane - 30) * 16) / 9));
  });
});
