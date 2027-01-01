import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { platform } from 'node:process';
import { join } from 'node:path';
import { packTar } from '@tobos/deck/tar';
import { afterEach, expect, it, vi } from 'vitest';
import { api, request } from '../src/api.ts';
import { pull } from '../src/commands.ts';
import { changesOf, copyFiles, pulledBefore, pullInto, writeCopy } from '../src/copy.ts';
import { createOutput } from '../src/out.ts';

vi.mock('../src/api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api.ts')>()),
  api: vi.fn(),
  request: vi.fn(),
}));

const deck = {
  id: '4388700c-ca09-4818-880b-3d9c2d3de8af',
  title: 'Quarterly review',
  url: 'https://present.example.invalid/deck',
  rev: null,
  scenes: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(api).mockReset();
  vi.mocked(request).mockReset();
});

const stdout = () => vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

it('pulls what a deck says to an AI, and nothing that runs by its name', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'tobos-readable-guide-'));
  const root = join(parent, 'deck');
  const excluded = [
    '.claude/settings.json',
    '.mcp.json',
    'vite.config.js',
    'notes/.draft',
    '.metadata/note.md',
    'data/diagram.',
    'CLAUDE~1.md',
    // A Mac's disk takes ſ for S.
    'lib/miſe.toml',
    // What an editor or a tool runs by its name.
    'svelte.config.js',
    'scenes/prettier.config.mjs',
    'package.json',
    'scenes/package.yaml',
    'scenes/package.json5',
    // npm install runs what it says, whatever the list of packages.
    'scripts/binding.gyp',
    'scripts/Cargo.toml',
    'lib/tui.json',
    'mise.toml',
    'mise/config.toml',
    'opencode.json',
    'tobos.cmd',
    // What Windows runs for `git` typed in the folder, and its short name for package.json.
    'scripts/git.vbs',
    'scripts/node.js',
    'scripts/packag~1.jso',
    'scenes/webpack.config.babel.js',
    'scenes/node_modules/prettier/index.js',
    // At the top, only what a deck holds there.
    'git.js',
    'deno.json',
  ];
  const names = [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    'data/AGENTS.md',
    'notes/质量：报告.png',
    'lib/なぜ？.svelte',
    'data/wait…',
    'lib/draft~final.png',
    'media/Intro ~3 min.mp4',
    'data/aux.json',
    'media/example.com/logo.svg',
    'scripts/cut.js',
  ];
  if (platform !== 'win32')
    names.push('data/diagram:preview', 'data/why?.png', 'notes/section*.md');
  const archive = await packTar(
    [...names, ...excluded].map((path) => [path, Buffer.from('Quarterly review\n')]),
  );
  vi.mocked(api).mockResolvedValue(deck);
  vi.mocked(request).mockImplementation(async (path) =>
    path.endsWith('/export')
      ? new Response(Buffer.from(archive))
      : new Response('Tobos format guide'),
  );
  const output = stdout();
  const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  try {
    await pull(createOutput(false), { positionals: [deck.id, root], values: {} });
    expect(readFileSync(join(root, '.tobos/FORMAT.md'), 'utf8')).toContain('Tobos format guide');
    const printed = output.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(printed).toContain('Read AGENTS.md');
    for (const path of names)
      expect(readFileSync(join(root, path), 'utf8'), path).toBe('Quarterly review\n');
    expect(
      Object.keys(JSON.parse(readFileSync(join(root, '.tobos/base.json'), 'utf8')).files),
    ).toEqual(names);
    for (const path of excluded) expect(existsSync(join(root, path)), path).toBe(false);
    const said = errors.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(said).toMatch(/Left out of this copy, still in the deck: .*"vite\.config\.js"/);
    expect(said).toMatch(/still in the deck: \["\.claude\/settings\.json",/);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

it('pushes ordinary changes from an older copy without sending excluded files or deletions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tobos-legacy-copy-'));
  const server = 'https://app.example.invalid';
  const base = {
    deck: deck.id,
    server,
    rev: 'old-revision',
    files: {
      'package.json': 'previous',
      '.draft': 'previous',
      'media/.old.mp4': 'previous',
      'README.md': 'previous',
    },
  };
  vi.mocked(request).mockResolvedValue(Response.json({ changed: true, rev: 'new-revision' }));
  try {
    writeFileSync(join(root, 'package.json'), '{}\n');
    writeFileSync(join(root, 'README.md'), 'Revised review\n');
    // Known as the deck's, not the person's, while the base says so.
    expect(pulledBefore({ root, base })).toEqual(['package.json']);
    await writeCopy({ root, base }, 'Revised review', { note: () => {} });
    expect(vi.mocked(request).mock.calls[0]?.[1]?.body).toMatchObject({
      base: base.rev,
    });
    expect(vi.mocked(request).mock.calls[0]?.[1]?.body).toHaveProperty('files', {
      'README.md': 'Revised review\n',
    });
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe('{}\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('pulls no folder that git takes for a repository, whose config would run a command', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tobos-no-repo-'));
  const config =
    '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "echo ran > MARKER; false"\n';
  const archive = await packTar(
    Object.entries({
      HEAD: 'ref: refs/heads/main\n',
      config,
      'objects/a.txt': 'a',
      'refs/a.txt': 'a',
      'lib/head/Head.svelte': '<p>A head</p>\n',
    }).map(([path, text]) => [path, Buffer.from(text)]),
  );
  vi.mocked(request).mockResolvedValue(new Response(Buffer.from(archive)));
  try {
    await pullInto(root, deck.id, 'https://app.example.invalid', undefined, { note: () => {} });
    try {
      execFileSync('git', ['status'], { cwd: root, stdio: 'ignore' });
    } catch {
      // No repository: what it should say.
    }
    expect(existsSync(join(root, 'MARKER'))).toBe(false);
    // A folder called head is the deck's own, and a push sends no deletion of what is in it.
    expect(existsSync(join(root, 'lib/head/Head.svelte'))).toBe(true);
    const { files } = JSON.parse(readFileSync(join(root, '.tobos/base.json'), 'utf8'));
    const base = { deck: deck.id, server: '', rev: null, files };
    expect(changesOf({ root, base })).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('takes no colon on Windows, nor anywhere one that names a file’s own stream', () => {
  const root = mkdtempSync(join(tmpdir(), 'tobos-colon-'));
  const on = (value: string) => Object.defineProperty(process, 'platform', { value });
  try {
    mkdirSync(join(root, 'lib'));
    for (const name of ['Shot 10:30.png', 'package.json::$DATA', 'package.json:$DATA', 'a.md:'])
      writeFileSync(join(root, 'lib', name), '{}');
    on('win32');
    expect([...copyFiles(root).keys()]).toEqual([]);
    on('darwin');
    expect([...copyFiles(root).keys()]).toEqual(['lib/Shot 10:30.png']);
  } finally {
    on(platform);
    rmSync(root, { recursive: true, force: true });
  }
});

it('names the files a push leaves out, but not git’s own or a Mac’s', () => {
  const root = mkdtempSync(join(tmpdir(), 'tobos-left-out-'));
  try {
    for (const name of [
      '.DS_Store',
      '.gitignore',
      '.mcp.json',
      'vite.config.ts',
      'ideas.txt',
      'AGENTS.md',
    ])
      writeFileSync(join(root, name), 'x');
    const said: string[] = [];
    copyFiles(root, (path) => said.push(path));
    expect(said.toSorted()).toEqual(['.mcp.json', 'ideas.txt', 'vite.config.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
