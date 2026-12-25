import { describe, expect, it } from 'vitest';
import { cropOf } from '../src/viewer/comment-marks.ts';
import { markFromQuery, markQuery } from '../src/viewer/mark.ts';

const ratio = (b: { w: number; h: number }) => b.w / b.h;

describe('the picture of a comment', () => {
  it('shows a small area with more room for its size than a large one, in the stage’s shape', () => {
    const small = cropOf({ kind: 'area', x: 900, y: 500, w: 60, h: 30 });
    // A third of the slide across at least: room to see what it is in.
    expect(small.w).toBe(640);
    expect(ratio(small)).toBeCloseTo(16 / 9);
    expect(small.x).toBeLessThan(900);
    expect(small.x + small.w).toBeGreaterThan(960);

    const large = cropOf({ kind: 'area', x: 200, y: 200, w: 1000, h: 500 });
    // 240 round it at most, then grown to 16:9 about its middle, and kept on the stage.
    expect(large.w).toBeCloseTo(((500 + 480) * 16) / 9);
    expect(ratio(large)).toBeCloseTo(16 / 9);
    expect(large.x).toBe(0);
  });

  it('stays on the stage, and never larger than it', () => {
    const corner = cropOf({ kind: 'area', x: 1850, y: 1040, w: 70, h: 40 });
    expect(corner.x + corner.w).toBeLessThanOrEqual(1920);
    expect(corner.y + corner.h).toBeLessThanOrEqual(1080);
    expect(cropOf({ kind: 'area', x: 0, y: 0, w: 1920, h: 1080 })).toEqual({
      x: 0,
      y: 0,
      w: 1920,
      h: 1080,
    });
  });

  it('centres a pin, or shows what it is on whole while that is small enough', () => {
    const pin = cropOf({ kind: 'point', x: 960, y: 540, w: 0, h: 0 });
    expect(pin).toEqual({ x: 640, y: 360, w: 640, h: 360 });
    const onTitle = cropOf({
      kind: 'point',
      x: 300,
      y: 200,
      w: 0,
      h: 0,
      target: { x: 100, y: 150, w: 1100, h: 100 },
    });
    expect(onTitle.x).toBeLessThanOrEqual(60);
    expect(onTitle.x + onTitle.w).toBeGreaterThanOrEqual(1240);
  });

  it('carries a mark in the render link and back', () => {
    const area = { kind: 'area' as const, x: 10.4, y: 20, w: 300, h: 40.6, n: 3 };
    expect(markFromQuery(markQuery(area))).toEqual({
      kind: 'area',
      x: 10,
      y: 20,
      w: 300,
      h: 41,
      n: 3,
    });
    const pin = {
      kind: 'point' as const,
      x: 5,
      y: 6,
      w: 0,
      h: 0,
      n: 2,
      target: { x: 1, y: 2, w: 3, h: 4 },
    };
    expect(markFromQuery(markQuery(pin))).toEqual(pin);
    expect(markFromQuery('line,1,2')).toBeNull();
    expect(markFromQuery('area,1,x,3,4')).toBeNull();
    expect(markFromQuery(null)).toBeNull();
  });
});
