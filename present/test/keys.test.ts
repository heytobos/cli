import { describe, expect, it } from 'vitest';
import { action } from '../src/viewer/keys.ts';

/** A key press as action() reads it, on the page's body unless told where. */
const press = (key: string, more: Partial<KeyboardEvent> = {}) =>
  ({ key, target: null, metaKey: false, ctrlKey: false, altKey: false, ...more }) as KeyboardEvent;

describe('the one key map', () => {
  it("leaves a field's keys to the field", () => {
    const field = { closest: (selector: string) => (selector.includes('textarea') ? {} : null) };
    expect(action(press('ArrowRight', { target: field as unknown as EventTarget }))).toBeNull();
  });
});
