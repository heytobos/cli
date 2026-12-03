import { describe, expect, it } from 'vitest';
import {
  arrange,
  DEFAULT_LAYOUT,
  dragLeft,
  dragNext,
  dragSlide,
  LIST_LEAST,
  loadAnimate,
  loadLayout,
  noteSize,
  NOTES_ROOM,
} from '../src/viewer/layout.ts';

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

  it('keeps Next no wider than Now as it comes, nor so tall that the scenes lose their room', () => {
    // Fitted, on a screen wide enough that the right column outgrows Now's slide.
    const wide = arrange(DEFAULT_LAYOUT, { ...screen, width: 2400 });
    expect(wide.next).toBeCloseTo(Math.min(wide.left, ((wide.pane - 30) * 16) / 9));
    expect(wide.next).toBeLessThan(2400 - wide.left - 18);
    // A short screen: Next as tall as the scenes leave it, under its caption.
    const short = arrange(
      { ...DEFAULT_LAYOUT, left: 0.45 },
      { ...screen, height: 400, notes: false, nextLabel: 44 },
    );
    expect((short.next * 9) / 16).toBeCloseTo(400 - 44 - LIST_LEAST);
  });

  it('gives Next the whole column once a divider was dragged, so dragging toward Now grows it', () => {
    const fitted = arrange(DEFAULT_LAYOUT, screen);
    const narrow = arrange({ ...DEFAULT_LAYOUT, left: 0.45 }, screen);
    expect(narrow.next).toBeCloseTo(1400 - narrow.left - 18);
    expect(narrow.next).toBeGreaterThan(narrow.left);
    expect(narrow.next).toBeGreaterThan(fitted.next);
    const shorter = arrange({ ...DEFAULT_LAYOUT, slide: 0.35 }, screen);
    expect(shorter.next).toBeCloseTo(1400 - shorter.left - 18);
  });

  it('leaves Next a column worth its size when there are no notes', () => {
    const { left, next } = arrange(DEFAULT_LAYOUT, { ...screen, notes: false });
    expect(left).toBeCloseTo(0.62 * 1400 - 9);
    expect(next).toBeCloseTo(1400 - left - 18);
  });

  it('keeps the notes to less than half of a short screen', () => {
    const { pane } = arrange(DEFAULT_LAYOUT, { ...screen, height: 600 });
    expect(pane).toBeGreaterThanOrEqual(600 - 0.45 * 600 - 9);
  });

  it('gives the slide the column when there are no notes', () => {
    expect(arrange(DEFAULT_LAYOUT, { ...screen, notes: false }).pane).toBe(800);
  });

  it("keeps a dragged slide no taller than the column's width allows", () => {
    const wide = { ...DEFAULT_LAYOUT, left: 0.5, slide: 0.8 };
    const { pane, fullSlide } = arrange(wide, screen);
    expect(pane).toBe(Math.min(0.8 * 800 - 9, fullSlide));
    expect(arrange({ ...wide, slide: 0.4 }, screen).pane).toBe(0.4 * 800 - 9);
  });

  it('widens the column for a slide dragged taller, so the divider stays where it was put', () => {
    const fitted = arrange(DEFAULT_LAYOUT, screen);
    const taller = arrange({ ...DEFAULT_LAYOUT, slide: (fitted.pane + 9 + 60) / 800 }, screen);
    expect(taller.pane).toBeCloseTo(fitted.pane + 60);
    expect(taller.left).toBeGreaterThan(fitted.left);
    // The slide still fills the column's width: no ground beside it.
    expect(taller.fullSlide).toBeCloseTo(taller.pane);
    // Shorter, the column narrows with it, down to its least.
    const shorter = arrange({ ...DEFAULT_LAYOUT, slide: 0.35 }, screen);
    expect(shorter.pane).toBe(0.35 * 800 - 9);
    expect(shorter.left).toBeCloseTo(0.45 * 1400 - 9);
  });

  it("grows the slide into the notes' room for a column dragged wider", () => {
    const fitted = arrange(DEFAULT_LAYOUT, screen);
    const wider = arrange({ ...DEFAULT_LAYOUT, left: 0.6 }, screen);
    expect(wider.left).toBeGreaterThan(fitted.left);
    expect(wider.pane).toBeCloseTo(wider.fullSlide);
    // The column goes where it was dragged; the slide as far as a dragged slide goes, the notes
    // keeping a fifth.
    const widest = arrange({ ...DEFAULT_LAYOUT, left: 0.8 }, screen);
    expect(widest.left).toBeCloseTo(0.8 * 1400 - 9);
    expect(widest.pane).toBeCloseTo(0.8 * 800 - 9);
  });

  it('keeps the column where it was dragged when the slide is dragged shorter, the notes as wide', () => {
    const both = arrange({ ...DEFAULT_LAYOUT, left: 0.7, slide: 0.4 }, screen);
    expect(both.left).toBeCloseTo(0.7 * 1400 - 9);
    expect(both.pane).toBeCloseTo(0.4 * 800 - 9);
    // Dragged taller than the column's width allows, the slide stops at that width.
    const tall = arrange({ ...DEFAULT_LAYOUT, left: 0.45, slide: 0.8 }, screen);
    expect(tall.pane).toBeCloseTo(tall.fullSlide);
  });

  it("sets Next's height by its divider, as far as its column's width lets it, the scenes taking the rest", () => {
    const fitted = arrange(DEFAULT_LAYOUT, { ...screen, nextLabel: 44 });
    // Dragged up: Next shorter, and narrower with it.
    const up = arrange({ ...DEFAULT_LAYOUT, next: 0.4 }, { ...screen, nextLabel: 44 });
    expect((up.next * 9) / 16).toBeCloseTo(0.4 * 800 - 9 - 44);
    expect(up.next).toBeLessThan(fitted.next);
    // Dragged down in a wide column: Next grows past Now's width, the scenes keeping their least.
    const wide = arrange(
      { ...DEFAULT_LAYOUT, left: 0.2, next: 0.95 },
      { ...screen, nextLabel: 44 },
    );
    expect((wide.next * 9) / 16).toBeCloseTo(800 - LIST_LEAST - 44);
  });

  it('keeps a divider within its range', () => {
    expect(dragSlide(700, 800)).toBe(0.8);
    expect(dragSlide(300, 800)).toBe(0.375);
    expect(dragSlide(10, 800)).toBe(0.3);
    expect(dragLeft(2000, 1400)).toBe(0.8);
    // As far toward Now as toward Next: a fifth of the width from either side.
    expect(dragLeft(420, 1400)).toBe(0.3);
    expect(dragLeft(100, 1400)).toBeCloseTo(0.2);
    expect(1 - dragLeft(100, 1400)).toBeCloseTo(dragLeft(2000, 1400));
    expect(dragNext(50, 800)).toBe(0.2);
    expect(dragNext(800, 800)).toBe(0.95);
  });

  it('sizes the notes in steps, within their range', () => {
    expect(noteSize(24, 1)).toBe(28);
    expect(noteSize(16, -1)).toBe(16);
    expect(noteSize(40, 1)).toBe(40);
  });

  it('reads a saved layout, and the default for anything else', () => {
    const stored = (value: string | null) => ({ getItem: () => value });
    expect(loadLayout(stored('{"left":0.6,"slide":0.5,"notes":32,"next":0.4}'))).toEqual({
      left: 0.6,
      slide: 0.5,
      notes: 32,
      next: 0.4,
    });
    // Saved before Next had a divider: Next fits its column.
    expect(loadLayout(stored('{"left":0.6,"slide":0.5,"notes":32}')).next).toBe(1);
    expect(loadLayout(stored('{"left":7,"notes":23}'))).toEqual(DEFAULT_LAYOUT);
    expect(loadLayout(stored('not json'))).toEqual(DEFAULT_LAYOUT);
    expect(loadLayout(undefined)).toEqual(DEFAULT_LAYOUT);
  });

  it("reads the audience's animations as on, unless turned off", () => {
    const stored = (value: string | null) => ({ getItem: () => value });
    expect([null, 'true', 'false'].map((v) => loadAnimate(stored(v)))).toEqual([true, true, false]);
    expect(loadAnimate(undefined)).toBe(true);
    const refused = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadAnimate(refused)).toBe(true);
  });
});
