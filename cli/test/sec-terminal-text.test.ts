import { expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';
import { notes, outline } from '../src/commands.ts';
import { createOutput } from '../src/out.ts';

vi.mock('../src/api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api.ts')>()),
  api: vi.fn(),
}));

it('escapes human output controls while preserving Unicode, line breaks and tabs', () => {
  const codes = [0x00, 0x08, 0x0b, 0x0d, 0x1f, 0x7f, 0x85, 0x9f, 0x202a, 0x202e, 0x2066, 0x2069];
  const text = `Café\t日本語\r\n${String.fromCharCode(...codes)}`;
  const escaped = `Café\t日本語\n${codes.map((code) => `\\u${code.toString(16).padStart(4, '0')}`).join('')}\n`;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  try {
    const human = createOutput(false);
    human.note(text);
    human.result({ text }, () => text);
    expect(stderr).toHaveBeenCalledWith(escaped);
    expect(stdout).toHaveBeenCalledWith(escaped);
    createOutput(true).result({ text }, () => text);
    expect(JSON.parse(String(stdout.mock.lastCall?.[0]))).toEqual({ text });
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
});

it('displays CRLF in notes, captions and outline titles as a line break', async () => {
  const title = 'Outline\r\nheading';
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/notes')
      ? { notes: { title: 'First\r\nsecond' }, captions: { title: 'Top\r\nbottom' } }
      : { title, version: 1, unplaced: [], scenes: [{ id: 'title', title, beats: ['in'] }] },
  );
  const out = createOutput(false);
  const args = { positionals: [], values: { deck: '4388700c-ca09-4818-880b-3d9c2d3de8af' } };
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    await notes(out, args);
    expect(String(stdout.mock.lastCall?.[0])).toContain('First\n    second');
    expect(String(stdout.mock.lastCall?.[0])).toContain('Top\n    bottom');
    await outline(out, args);
    expect(String(stdout.mock.lastCall?.[0])).toContain('Outline\nheading');
  } finally {
    stdout.mockRestore();
    vi.mocked(api).mockReset();
  }
});
