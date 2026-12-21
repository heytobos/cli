import { describe, expect, test } from 'vitest';
import { captionLines, captionOfBeat, linesOfBeat } from '../src/captions.ts';

describe('a caption on a scene of several beats', () => {
  test('gives each beat its own line, in order', () => {
    const text = 'Models,\nData,\nDevices,\nLater';
    expect([0, 1, 2, 3].map((b) => captionOfBeat(text, b, 4))).toEqual([
      'Models,',
      'Data,',
      'Devices,',
      'Later',
    ]);
  });

  test('keeps the words before a beat without a line, or with an empty one', () => {
    expect(captionOfBeat('One\n\nThree', 1, 4)).toBe('One');
    expect(captionOfBeat('One\n\nThree', 2, 4)).toBe('Three');
    expect(captionOfBeat('One', 3, 4)).toBe('One');
  });

  test('shows the lines past the last beat with it, as paragraphs', () => {
    expect(captionOfBeat('One\nTwo\nThree\nFour', 1, 2)).toBe('Two\n\nThree\n\nFour');
    expect(captionOfBeat('One\nTwo\n\nFour', 1, 2)).toBe('Two\n\nFour');
    // A last beat without a line of its own: the words before it, and those after.
    expect(captionOfBeat('A\nB\n\nD', 2, 3)).toBe('B\n\nD');
  });

  test('shows nothing before its first words', () => {
    expect(captionOfBeat('\nTwo', 0, 3)).toBe('');
    expect(captionOfBeat('\nTwo', 2, 3)).toBe('Two');
  });

  test('leaves a scene of one beat its caption whole', () => {
    expect(captionOfBeat('A paragraph.\n\nAnother.', 0, 1)).toBe('A paragraph.\n\nAnother.');
  });
});

describe('its lines', () => {
  test('lose the empty ones at the end, and their spaces', () => {
    expect(captionLines(' One \nTwo\n\n')).toEqual(['One', 'Two']);
    expect(captionLines('')).toEqual(['']);
  });

  test('the beat on stage shows, as the deck page marks them', () => {
    const lines = ['One', '', 'Three', 'Four'];
    expect(linesOfBeat(lines, 1, 3)).toEqual([0]);
    expect(linesOfBeat(lines, 2, 3)).toEqual([2, 3]);
    expect(linesOfBeat(lines, 0, 3)).toEqual([0]);
  });
});
