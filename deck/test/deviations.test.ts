import { describe, expect, it } from 'vitest';
import { tokensOf } from '../src/deviations.ts';
import {
  buildDeck,
  formatLookRecord,
  lookRecordOf,
  memoryTree,
  type Problem,
} from '../src/index.ts';

/**
 * The linter of a deck's deviations from its theme: on a deck that follows a theme, what its own
 * files write by hand where the theme has a token is a warning, and never anything more.
 */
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
