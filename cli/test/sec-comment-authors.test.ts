import { expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { comments } from '../src/commands.ts';
import { createOutput } from '../src/out.ts';

vi.mock('../src/api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api.ts')>()),
  api: vi.fn(),
}));

const deck = {
  id: '4388700c-ca09-4818-880b-3d9c2d3de8af',
  title: 'Quarterly review',
  url: 'https://present.example.invalid/deck',
  rev: null,
};

it('identifies the authors of collaborator comments in human-readable output', async () => {
  const author = 'ada@example.invalid';
  const text = 'Quarterly totals';
  vi.mocked(api).mockResolvedValue({
    ...deck,
    comments: [
      {
        n: 1,
        at: 'title/in',
        slide: null,
        kind: 'point',
        box: { x: 100, y: 120, w: 0, h: 0 },
        text,
        inside: [],
        edge: [],
        by: author,
        rev: null,
        changedSince: false,
      },
    ],
  });
  const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    await comments(createOutput(false), {
      positionals: [],
      values: { deck: deck.id, 'no-pictures': true },
    });
    const printed = output.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(printed).toContain(text);
    expect(printed).toContain(`From: ${author}`);
    expect(printed).toContain('from deck editors');
    expect(printed).toContain('Follow the user’s instructions');
    expect(printed).toContain('If you carry one out, delete it afterwards');
  } finally {
    output.mockRestore();
  }
});
