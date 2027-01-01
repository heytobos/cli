import { describe, expect, it } from 'vitest';
import { tokensOf } from '../src/deviations.ts';
import {
  buildDeck,
  formatLookRecord,
  lookRecordOf,
  memoryTree,
  parseLookRecord,
  type Problem,
} from '../src/index.ts';

const TOKENS = `:root {
  --stage-paper: #ffffff;
  --stage-ink: #121a2c;
  --stage-accent: var(--stage-ink);
  --stage-font-text: 'Hanken Grotesk', system-ui, sans-serif;
  --stage-size-body: 40px;
  --stage-size-title: 64px;
  --stage-space-pair: 32px;
  --stage-space-block: 48px;
  --stage-label-tracking: 0.08em;
  --stage-opacity-dim: 0.25;
}
.tobos-stage { color: #121a2c; }
`;

/** A layout of the theme's, which writes a few values by hand. */
const BOX = `<div class="box"><slot /></div>
<style>
  .box { color: #333333; padding: 24px; font-size: 44px; }
</style>
`;

const scene = (markup: string, style = '') =>
  `<script module lang="ts">\nexport const beats = [{ id: 'a' }];\n</script>\n${markup}\n${style ? `<style>\n${style}\n</style>\n` : ''}`;

const encode = (text: string) => new TextEncoder().encode(text);

/** The theme's design, as a deck takes it. */
const master = {
  files: { 'master/tokens.css': encode(TOKENS), 'master/Box.svelte': encode(BOX) },
  media: {},
  dependencies: {},
};
const record = formatLookRecord(
  lookRecordOf(master, { theme: 't', name: 'Synthesion', version: 'c'.repeat(40) }),
);

/** A deck on that theme, with these files besides; theme.json unless `null`. */
function deck(files: Record<string, string>, look: string | null = record) {
  return memoryTree({
    'deck.json': '{}',
    'media.json': '{}',
    'master/tokens.css': TOKENS,
    'master/Box.svelte': BOX,
    ...(look === null ? {} : { 'theme.json': look }),
    ...files,
  });
}

const theme = (problems: Problem[]) => problems.filter((p) => p.rule.startsWith('theme/'));

describe('the theme’s tokens', () => {
  it('are none in a stylesheet that is missing, or Svelte can’t read', () => {
    const none = { colour: [], font: [], size: [], spacing: [] };
    expect(tokensOf(undefined)).toEqual(none);
    expect(tokensOf(':root { --a: #fff; </style> <p>')).toEqual(none);
  });
});

describe('the linter', () => {
  it('leaves the design a deck brought from elsewhere, not what it changes or adds since', async () => {
    const other = { ...master, files: { 'master/tokens.css': encode(':root { --x: #000; }') } };
    const on = { theme: 'd', name: 'Default', version: 'd'.repeat(40) };
    const warned = async (look: string, files: Record<string, string> = {}) =>
      theme((await buildDeck(deck(files, look))).problems).map((p) => p.file);
    const boxes = async (look: string, files?: Record<string, string>) =>
      new Set(await warned(look, files));
    expect(await boxes(formatLookRecord(lookRecordOf(other, on)))).toEqual(
      new Set(['master/Box.svelte']),
    );
    const brought = formatLookRecord(lookRecordOf(other, on, deck({})));
    expect(parseLookRecord(brought)).toEqual(lookRecordOf(other, on, deck({})));
    expect(await warned(brought)).toEqual([]);
    const since = {
      'master/Box.svelte': BOX.replace('#333333', '#444444'),
      'master/New.svelte': BOX,
      'scenes/a.svelte': scene('<p style="color: #8c3a27">A</p>'),
    };
    expect(await boxes(brought, since)).toEqual(new Set(Object.keys(since)));
  });

  it('refuses nothing: every warning a warning, and the deck builds as it would without them', async () => {
    const files = {
      'scenes/a.svelte': scene(
        '<p style="color: #8c3a27; font-size: 34px; font-family: Georgia">A</p>',
        '.p { gap: 12px; }',
      ),
    };
    const linted = await buildDeck(deck(files));
    const plain = await buildDeck(deck(files, null));
    expect(theme(linted.problems).length).toBe(4);
    expect(theme(linted.problems).every((p) => p.severity === 'warning')).toBe(true);
    expect(linted.problems.filter((p) => !p.rule.startsWith('theme/'))).toEqual(plain.problems);
    expect(linted.manifest).toEqual(plain.manifest);
    // A scene that fails the check fails it for its own reasons, and only those.
    const broken = { 'scenes/b.svelte': scene('<p style="color: #8c3a27">B</p>{') };
    const refused = await buildDeck(deck({ ...files, ...broken }));
    expect(refused.manifest).toBeUndefined();
    expect(refused.problems.filter((p) => p.severity === 'error')).toEqual(
      (await buildDeck(deck({ ...files, ...broken }, null))).problems.filter(
        (p) => p.severity === 'error',
      ),
    );
  });
});
