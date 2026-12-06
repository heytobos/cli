import { describe, expect, it } from 'vitest';
import { arrange, DEFAULT_LAYOUT, dragLeft, dragNext } from '../src/viewer/layout.ts';

describe("the presenter's view's layout", () => {
  it('holds Next where it is when a divider is first dragged while Next is as wide as Now', () => {
    const at = { width: 1512, height: 790, label: 30, notes: true, nextLabel: 44 };
    const fitted = arrange(DEFAULT_LAYOUT, at);
    expect(fitted.held).toBe(true);
    // Next's divider, under its caption and frame, as the view places it.
    const nextAt = 44 + (fitted.next * 9) / 16 + 9;
    const held = { ...DEFAULT_LAYOUT, next: dragNext(nextAt, 790) };
    // The column's divider a hair to the right: Next as it was, not its column's width.
    const moved = arrange({ ...held, left: dragLeft(fitted.left + 9 + 2, 1512) }, at);
    expect(moved.next).toBeCloseTo(fitted.next, 0);
    expect(moved.held).toBe(false);
    // Without the hold, it would jump.
    const jumped = arrange({ ...DEFAULT_LAYOUT, left: dragLeft(fitted.left + 11, 1512) }, at);
    expect(jumped.next).toBeGreaterThan(fitted.next + 20);
    // Next filling its column: nothing to hold.
    expect(arrange(DEFAULT_LAYOUT, { ...at, width: 1400, height: 800 }).held).toBe(false);
  });
});
