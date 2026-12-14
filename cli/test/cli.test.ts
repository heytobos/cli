import { execFile, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parseId } from '../src/copy.ts';
import { commandHelp, HELP } from '../src/help.ts';

const main = join(import.meta.dirname, '../src/main.ts');
const config = mkdtempSync(join(tmpdir(), 'tobos-cli-'));

function run(args: string[], input?: string) {
  return spawnSync('node', [main, ...args], {
    encoding: 'utf8',
    input,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: config,
      TOBOS_SERVER: 'http://127.0.0.1:9',
      TOBOS_TOKEN: '',
    },
  });
}

describe('tobos', () => {
  it("reads a deck's id", () => {
    const id = '4388700c-ca09-4818-880b-3d9c2d3de8af';
    expect(parseId(id)).toBe(id);
    expect(() => parseId('ada/first-deck')).toThrow('`tobos ls` lists them');
  });

  it('prints one JSON object for an error, with a stable exit code', () => {
    const result = run(['whoami', '--json']);
    expect(result.status).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      error: expect.stringContaining('tobos login'),
    });
  });

  it('rejects unknown commands and options', () => {
    expect(run(['frobnicate']).status).toBe(1);
    const bad = run(['push', '--frobnicate', '--json']);
    expect(bad.status).toBe(1);
    expect(JSON.parse(bad.stdout).error).toContain('tobos help');
  });

  it("gives no presenter's link: presenting starts on the deck's page alone", () => {
    const asked = run(['open', '--presenter', '--json']);
    expect(asked.status).toBe(1);
    expect(JSON.parse(asked.stdout).error).toContain("Unknown option '--presenter'");
    expect(run(['help']).stdout).not.toContain('--presenter');
  });

  it('prints the deck’s page at once, its share link waited for a moment at most, from a server that never answers (TOB-574)', async () => {
    // A server that takes every request and answers none.
    const server = createServer(() => {});
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const id = '0d4b7a62-8f5e-4c1b-9a3e-2f6c8d1e5b70';
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const started = Date.now();
    try {
      const { stdout } = await promisify(execFile)(
        'node',
        [main, 'open', '--deck', id, '--print', '--json'],
        {
          env: {
            ...process.env,
            HOME: config,
            CLAUDE_CONFIG_DIR: '',
            XDG_CONFIG_HOME: config,
            TOBOS_SERVER: origin,
            TOBOS_TOKEN: 'tobos_test',
          },
          timeout: 15_000,
        },
      );
      // The page, and no word of a link it couldn't learn.
      expect(JSON.parse(stdout)).toEqual({
        url: `${origin}/${id}`,
        opened: false,
        pushed: false,
        problems: [],
      });
      expect(Date.now() - started).toBeLessThan(6_000);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }, 20_000);

  it('prints the deck’s page where the server says it is, on Present’s origin, not the one the CLI talks to', async () => {
    const id = '0d4b7a62-8f5e-4c1b-9a3e-2f6c8d1e5b70';
    const server = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ id, url: `https://present.example/${id}`, shareLink: null, scenes: [] }),
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { stdout } = await promisify(execFile)(
        'node',
        [main, 'open', 'intro', '--deck', id, '--print', '--json'],
        {
          env: {
            ...process.env,
            HOME: config,
            CLAUDE_CONFIG_DIR: '',
            XDG_CONFIG_HOME: config,
            TOBOS_SERVER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            TOBOS_TOKEN: 'tobos_test',
          },
        },
      );
      expect(JSON.parse(stdout)).toMatchObject({
        url: `https://present.example/${id}#intro`,
        shareLink: null,
      });
    } finally {
      server.close();
    }
  });

  it('asks a move to another drive with --dry, printing the question the web asks, and moves between a workspace’s drives with --from', async () => {
    const bodies: Record<string, unknown>[] = [];
    const paths: string[] = [];
    const server = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk) => (text += chunk));
      request.on('end', () => {
        const body = JSON.parse(text) as Record<string, unknown>;
        bodies.push(body);
        paths.push(request.url!);
        // A server from before --dry and --from: its page for an address it hasn't.
        if (body.workspace === 'Old') {
          response.writeHead(404, { 'content-type': 'text/html' });
          response.end('<!doctype html><title>Not Found</title>');
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            body.dry
              ? {
                  dry: true,
                  to: 'General in Acme: its 3 other members reach it',
                  decks: ['d1'],
                  seats: [{ email: 'kit@example.com', seat: 'given' }],
                  question: {
                    title: 'Move “Pitch” to Acme / General?',
                    lines: ['It stays in Acme: it can’t be moved back to Personal.'],
                    action: 'Hand over to Acme',
                  },
                  drives: ['Sales'],
                }
              : {
                  to: 'General in Acme: its 3 other members reach it',
                  decks: ['d1'],
                  seats: [],
                  unshared: 0,
                  shortcutsDropped: 0,
                  themeKept: false,
                },
          ),
        );
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const tobos = (args: string[]) =>
      promisify(execFile)('node', [main, ...args], {
        env: {
          ...process.env,
          HOME: config,
          CLAUDE_CONFIG_DIR: '',
          XDG_CONFIG_HOME: config,
          TOBOS_SERVER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          TOBOS_TOKEN: 'tobos_test',
        },
      });
    try {
      const dry = await tobos([
        'mv',
        'Pitch',
        '--workspace',
        'Acme',
        '--drive',
        'General',
        '--dry',
      ]);
      expect(dry.stdout).toBe(
        [
          'Move “Pitch” to Acme / General?',
          '- It stays in Acme: it can’t be moved back to Personal.',
          'Its other shared drives you add decks to (--drive <name>): Sales.',
          'Nothing moved. Once the person says yes, run it again without --dry, with --seat kit@example.com.',
          '',
        ].join('\n'),
      );
      expect(bodies.at(-1)).toMatchObject({ decks: ['Pitch'], workspace: 'Acme', dry: true });

      const between = await tobos([
        'mv',
        'Pitch',
        '/Clients',
        '--workspace',
        'Acme',
        '--from',
        'My drive',
        '--drive',
        'General',
      ]);
      expect(bodies.at(-1)).toEqual({
        decks: ['Pitch'],
        folders: ['/Clients'],
        workspace: 'Acme',
        drive: 'General',
        from: 'My drive',
        seats: [],
      });
      expect(between.stdout).toBe(
        'Moved 2 items (1 deck) to General in Acme: its 3 other members reach it.\n',
      );
      // Both go where a server from before them has no address; a handover alone, as before.
      await tobos(['mv', 'Pitch', '--workspace', 'Acme']);
      expect(paths).toEqual(['/api/drive/move/drive', '/api/drive/move/drive', '/api/drive/move']);
      const old = await tobos(['mv', 'Pitch', '--workspace', 'Old', '--dry', '--json']).catch(
        (error: { code: number; stdout: string }) => error,
      );
      expect('code' in old && old.code).toBe(1);
      expect(JSON.parse(old.stdout).error).toBe(
        "This Tobos server can't do --from or --dry yet: nothing moved. Try again once it updates.",
      );
    } finally {
      server.close();
    }
    // Neither goes without --workspace, nor --seat with --from, and nothing is sent.
    for (const args of [
      ['mv', 'Pitch', '/Elsewhere', '--dry'],
      ['mv', 'Pitch', '/Elsewhere', '--from', 'General'],
      ['mv', 'Pitch', '--workspace', 'Acme', '--from', 'General', '--seat', 'kit@example.com'],
    ]) {
      const refused = run([...args, '--json']);
      expect(refused.status, args.join(' ')).toBe(1);
      expect(JSON.parse(refused.stdout).error, args.join(' ')).toMatch(/--workspace|--seat goes/);
    }
  });

  it('says when the server names a newer CLI: once on stderr, or in the --json result', async () => {
    const server = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'tobos-latest-cli': '0.2.0' });
      response.end(JSON.stringify({ email: 'ada@example.com' }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    // A released CLI has its version built in; from source it is "dev", unless set like this.
    const whoami = (version: string | null, ...args: string[]) =>
      promisify(execFile)(
        'node',
        [
          ...(version
            ? ['--import', `data:text/javascript,globalThis.TOBOS_VERSION="${version}"`]
            : []),
          main,
          'whoami',
          ...args,
        ],
        {
          env: {
            ...process.env,
            // The skill refresh runs too: keep it away from this machine's harnesses.
            HOME: config,
            CLAUDE_CONFIG_DIR: '',
            XDG_CONFIG_HOME: config,
            TOBOS_SERVER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            TOBOS_TOKEN: 'tobos_test',
          },
        },
      );
    try {
      const [human, json, current, dev] = await Promise.all([
        whoami('0.1.0'),
        whoami('0.1.0', '--json'),
        whoami('0.2.0'),
        whoami(null),
      ]);
      const line = 'tobos 0.2.0 is out (you have 0.1.0): npm i -g @tobos/cli';
      expect(human.stderr).toBe(`${line}\n`);
      expect(json.stderr).toBe('');
      expect(JSON.parse(json.stdout)).toMatchObject({ email: 'ada@example.com', update: line });
      expect(current.stderr).toBe('');
      expect(dev.stderr).toBe('');
    } finally {
      server.close();
    }
  });

  it('logs in by a code the person approves: the address first, then, run again, the token, through a proxy’s error, with the ref it was given; another server forgets it', async () => {
    /** What the server is asked, and its answers to the agent's polls, in turn. */
    const asked: string[] = [];
    /** What each poll sent. */
    const polled: Record<string, string>[] = [];
    const polls = [
      [400, { error: 'authorization_pending' }],
      [502, 'Bad gateway'],
      [200, { access_token: 'tobos_granted', token_type: 'Bearer' }],
    ] as const;
    const server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url} ${request.headers.authorization ?? ''}`.trim());
      response.setHeader('content-type', 'application/json');
      if (request.url === '/oauth/device')
        return response.end(
          JSON.stringify({
            device_code: 'tobos_device_x',
            user_code: 'BCDF-GHJK',
            verification_uri: `${origin}/connect`,
            verification_uri_complete: `${origin}/connect?code=BCDF-GHJK`,
            expires_in: 600,
            interval: 0,
          }),
        );
      if (request.url === '/oauth/token') {
        const [status, body] = polls[asked.filter((a) => a.includes('/oauth/token')).length - 1]!;
        let sent = '';
        request.on('data', (chunk) => (sent += chunk));
        request.on('end', () => {
          polled.push(JSON.parse(sent));
          response.statusCode = status;
          response.end(typeof body === 'string' ? body : JSON.stringify(body));
        });
        return;
      }
      response.end(JSON.stringify({ email: 'ada@example.com' }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const home = mkdtempSync(join(tmpdir(), 'tobos-cli-'));
    const login = (...args: string[]) =>
      new Promise<{ status: number; json: Record<string, unknown> }>((done) =>
        execFile(
          'node',
          [main, 'login', ...args, '--json'],
          {
            env: {
              ...process.env,
              XDG_CONFIG_HOME: home,
              TOBOS_SERVER: args.includes('--server') ? '' : origin,
              TOBOS_TOKEN: '',
              TOBOS_NO_BROWSER: '1',
            },
          },
          (error, stdout) =>
            done({ status: error ? Number(error.code) : 0, json: JSON.parse(stdout) }),
        ),
      );
    const stored = () => JSON.parse(readFileSync(join(home, 'tobos/config.json'), 'utf8'));
    try {
      // No browser here: it prints the address for the person, and keeps the code.
      expect(await login()).toEqual({
        status: 3,
        json: {
          waiting: true,
          url: `${origin}/connect?code=BCDF-GHJK`,
          code: 'BCDF-GHJK',
          next: 'tobos login',
        },
      });
      expect(stored().device).toMatchObject({
        deviceCode: 'tobos_device_x',
        userCode: 'BCDF-GHJK',
      });
      // Run again, it waits on the same code. A proxy's error is no answer: the code stays. The
      // ref given now, of the visit that brought the person, goes with every poll from now on.
      expect(await login('--ref', 'visit-1')).toMatchObject({ status: 1, json: { ok: false } });
      expect(stored().device).toMatchObject({ deviceCode: 'tobos_device_x', ref: 'visit-1' });
      // And again: it saves the token once approved.
      expect(await login()).toEqual({
        status: 0,
        json: { email: 'ada@example.com', server: origin },
      });
      expect(asked.filter((a) => a.startsWith('POST /oauth/device'))).toHaveLength(1);
      expect(polled.map((p) => p.ref)).toEqual(['visit-1', 'visit-1', 'visit-1']);
      expect(asked.at(-1)).toBe('GET /api/me Bearer tobos_granted');
      expect(stored()).toMatchObject({ token: 'tobos_granted', email: 'ada@example.com' });
      expect(stored()).not.toHaveProperty('device');
      // Logging in to another server forgets this one's token, so it can't go there.
      const other = origin.replace('127.0.0.1', 'localhost');
      expect((await login('--server', other)).status).toBe(3);
      expect(stored()).toMatchObject({ server: other });
      expect(stored()).not.toHaveProperty('token');
      expect(stored()).not.toHaveProperty('email');
    } finally {
      server.close();
    }
  });

  it('keeps a login that works, asking for no other; one that replaces a token ends it, on this server and on the last (TOB-662)', async () => {
    /** The tokens the server takes, and what it is asked. */
    const live = new Set(['tobos_old']);
    const asked: string[] = [];
    const server = createServer((request, response) => {
      const token = (request.headers.authorization ?? '').replace(/^Bearer /, '');
      asked.push(`${request.method} ${request.url} ${token}`.trim());
      response.setHeader('content-type', 'application/json');
      const answer = (status: number, body: unknown) => {
        response.statusCode = status;
        response.end(JSON.stringify(body));
      };
      if (request.url === '/oauth/device')
        return answer(200, {
          device_code: 'tobos_device_y',
          user_code: 'BCDF-GHJK',
          verification_uri_complete: `${origin}/connect?code=BCDF-GHJK`,
          expires_in: 600,
          interval: 0,
        });
      if (request.url === '/oauth/token') {
        live.add('tobos_new');
        return answer(200, { access_token: 'tobos_new', token_type: 'Bearer' });
      }
      if (!live.has(token)) return answer(401, { error: 'Log in again.' });
      if (request.url === '/api/logout') {
        live.delete(token);
        return answer(200, { revoked: true });
      }
      return answer(200, { email: 'ada@example.com' });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const home = mkdtempSync(join(tmpdir(), 'tobos-cli-'));
    mkdirSync(join(home, 'tobos'));
    writeFileSync(
      join(home, 'tobos/config.json'),
      JSON.stringify({ server: origin, token: 'tobos_old', email: 'ada@example.com' }),
    );
    const login = (...args: string[]) =>
      new Promise<{ status: number; json: Record<string, unknown> }>((done) =>
        execFile(
          'node',
          [main, 'login', ...args, '--json'],
          {
            env: {
              ...process.env,
              XDG_CONFIG_HOME: home,
              TOBOS_SERVER: args.includes('--server') ? '' : origin,
              TOBOS_TOKEN: '',
              TOBOS_NO_BROWSER: '1',
            },
          },
          (error, stdout) =>
            done({ status: error ? Number(error.code) : 0, json: JSON.parse(stdout) }),
        ),
      );
    const stored = () => JSON.parse(readFileSync(join(home, 'tobos/config.json'), 'utf8'));
    try {
      // Its token works: it says so, and asks the person nothing.
      expect(await login()).toEqual({
        status: 0,
        json: { email: 'ada@example.com', server: origin, already: true },
      });
      expect(asked).toEqual([`GET /api/me tobos_old`]);
      // Its token doesn't work there: an address to approve, then, approved, the new token. The
      // old one is ended there too, in case only the asking failed.
      live.delete('tobos_old');
      expect((await login()).status).toBe(3);
      expect(stored()).toMatchObject({ token: 'tobos_old' });
      asked.length = 0;
      expect((await login()).status).toBe(0);
      expect(stored()).toMatchObject({ token: 'tobos_new' });
      expect(asked.slice(-2)).toEqual(['POST /api/logout tobos_old', 'GET /api/me tobos_new']);
      expect(live).toEqual(new Set(['tobos_new']));
      // A server that can't be reached changes nothing: the token stays, and works.
      expect((await login('--server', 'http://127.0.0.1:9')).status).toBe(1);
      expect(stored()).toMatchObject({ server: origin, token: 'tobos_new' });
      expect(live).toEqual(new Set(['tobos_new']));
      // A login to another server drops this one's token, and ends it here.
      const other = origin.replace('127.0.0.1', 'localhost');
      expect((await login('--server', other)).status).toBe(3);
      expect(stored()).not.toHaveProperty('token');
      expect(live).toEqual(new Set());
    } finally {
      server.close();
    }
  });

  it('gives each command its own help, which names every option the command takes', () => {
    const cli = readFileSync(main, 'utf8');
    const table = cli.slice(
      cli.indexOf('const TABLE'),
      cli.indexOf('\n};', cli.indexOf('const TABLE')),
    );
    // Each command's entry, from its name to the next's.
    const commands = table
      .split(/^(?=  \w+: \{)/m)
      .slice(1)
      .map((entry) => ({
        name: /^  (\w+)/.exec(entry)![1]!,
        // An option with a short name may go by it alone: `-m "what changed"`.
        options: [...entry.matchAll(/^\s+'?([\w-]+)'?: \{ (type[^}]*)\}/gm)].map((o) => ({
          long: o[1]!,
          short: /short: '([^']*)'/.exec(o[2]!)?.[1],
        })),
      }));
    expect(commands.length).toBeGreaterThan(10);
    // Refused, naming what to use instead; or going in the next release.
    const unsaid = new Set(['mail --trash', 'mail --untrash', 'new --from']);
    for (const { name, options } of commands) {
      const help = commandHelp(name);
      expect(help, name).toBeDefined();
      expect(help, name).not.toBe(HELP);
      expect(help, name).toContain(`tobos ${name}`);
      expect(help, name).toContain('`tobos --help` has every command');
      // Command options must not shadow COMMON (--help / -h / --json) or duplicate a short flag.
      const shorts = new Set(['h']);
      for (const { long, short } of options) {
        expect(['help', 'json'], `${name} --${long}`).not.toContain(long);
        if (short !== undefined) {
          expect(short, `${name} -${short}`).toMatch(/^\w$/);
          expect(shorts.has(short), `${name} -${short}`).toBe(false);
          shorts.add(short);
        }
      }
      const missing = options
        .filter(
          ({ long, short }) =>
            !unsaid.has(`${name} --${long}`) &&
            !help!.includes(`--${long}`) &&
            !(short && help!.includes(`-${short} `)),
        )
        .map(({ long }) => long);
      expect(missing, name).toEqual([]);
    }
    // Not another command's rows; a sub-command's alone where it names one.
    expect(commandHelp('ls')).not.toContain('tobos pull');
    // Narrowed, a sub-command keeps the command's general rows: what --deck is, for one.
    const move = commandHelp('outline', 'move');
    expect(move).toContain('tobos outline <op> … [--deck <id>]');
    expect(move).not.toContain('tobos outline place');
    // CLI entry point wiring: full help, per-command help, sub-command help, and unknown command.
    expect(run(['--help']).stdout).toBe(HELP);
    expect(run(['help']).stdout).toBe(HELP);
    expect(run(['open', '--help']).stdout).toBe(commandHelp('open'));
    expect(run(['help', 'open']).stdout).toBe(commandHelp('open'));
    const search = run(['mail', 'search', '--help']).stdout;
    expect(search).toBe(commandHelp('mail', 'search'));
    expect(search).toContain('tobos mail search');
    expect(search).not.toContain('tobos mail send');
    const unknown = run(['help', 'bogus']);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('Unknown command "bogus"');
  });

  it('lists each drive with its folders, empty ones and their links too, then its decks; decks of no drive of theirs apart', async () => {
    const deck = (id: string, title: string, more: Record<string, unknown>) => ({
      id,
      title,
      role: 'owner',
      rev: null,
      url: `https://present.example/${id}`,
      shareLink: null,
      scenes: [],
      ...more,
    });
    const listed = {
      decks: [
        deck('d1', 'Acme pitch', {
          where: 'My drive in Personal',
          driveId: 'p',
          folder: '/Customers',
        }),
        deck('d2', 'Roadmap', {
          where: 'Sales in Acme',
          driveId: 's1',
          folder: '/',
          shareLink: 'https://present.example/s/abc',
        }),
        // In another workspace of the same name: its own drive, by its id.
        deck('d4', 'Budget', { where: 'Sales in Acme', driveId: 's2', folder: '/' }),
        deck('d3', 'Their talk', { role: 'editor', owner: 'bo@example.com' }),
      ],
      themes: [],
      drives: [
        {
          id: 'p',
          where: 'My drive in Personal',
          workspace: 'Personal',
          drive: 'My drive',
          folders: [
            { path: '/Customers', shareLink: 'https://present.example/f/xyz' },
            { path: '/Talks', shareLink: null },
          ],
        },
        { id: 'a', where: 'My drive in Acme', workspace: 'Acme', drive: 'My drive', folders: [] },
        { id: 's1', where: 'Sales in Acme', workspace: 'Acme', drive: 'Sales', folders: [] },
        { id: 's2', where: 'Sales in Acme', workspace: 'Acme', drive: 'Sales', folders: [] },
      ],
      sharedFolders: [],
    };
    let answer: unknown = listed;
    const server = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const ls = (...args: string[]) =>
      promisify(execFile)('node', [main, 'ls', ...args], {
        env: {
          ...process.env,
          HOME: config,
          CLAUDE_CONFIG_DIR: '',
          XDG_CONFIG_HOME: config,
          TOBOS_SERVER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          TOBOS_TOKEN: 'tobos_test',
        },
      }).then((r) => r.stdout);
    try {
      expect(await ls()).toBe(
        [
          'My drive in Personal',
          '/Customers/',
          '      share link, for people without an account: https://present.example/f/xyz',
          '/Talks/',
          '      share link: off (the person turns it on under the folder’s Share, in Tobos)',
          'd1  /Customers/Acme pitch',
          '      share link: off (the person turns it on under Share, on the deck’s page)',
          '',
          'My drive in Acme',
          'No decks or folders yet.',
          '',
          'Sales in Acme',
          'd2  Roadmap',
          '      share link, for people without an account: https://present.example/s/abc',
          '',
          'Sales in Acme',
          'd4  Budget',
          '      share link: off (the person turns it on under Share, on the deck’s page)',
          '',
          'Decks shared with you',
          'd3  Their talk  (bo@example.com’s, you edit)',
          '      share link: off (the person turns it on under Share, on the deck’s page)',
          '',
        ].join('\n'),
      );
      expect(JSON.parse(await ls('--json'))).toEqual(listed);
      // No decks: said, and the folders still listed.
      answer = { ...listed, decks: [], drives: listed.drives.slice(0, 1) };
      expect(await ls()).toBe(
        [
          'No decks yet. `tobos new "Title"` starts one.',
          '',
          'My drive in Personal',
          '/Customers/',
          '      share link, for people without an account: https://present.example/f/xyz',
          '/Talks/',
          '      share link: off (the person turns it on under the folder’s Share, in Tobos)',
          '',
        ].join('\n'),
      );
      // An older server, with no drives: the decks as before.
      answer = { decks: [deck('d1', 'Acme pitch', { folder: '/Customers' })] };
      expect(await ls()).toBe(
        'd1  /Customers/Acme pitch\n      share link: off (the person turns it on under Share, on the deck’s page)\n',
      );
    } finally {
      server.close();
    }
  });

  it("does without a config file it can't read when the environment names the server and token", () => {
    const broken = mkdtempSync(join(tmpdir(), 'tobos-cli-'));
    mkdirSync(join(broken, 'tobos', 'config.json'), { recursive: true });
    const env = { ...process.env, XDG_CONFIG_HOME: broken, TOBOS_SERVER: 'http://tobos.test' };
    // Without a token there, the file is needed: said in a line, not a stack.
    const whoami = spawnSync('node', [main, 'whoami', '--json'], {
      encoding: 'utf8',
      env: { ...env, TOBOS_TOKEN: '' },
    });
    expect(whoami.status).toBe(1);
    expect(JSON.parse(whoami.stdout).error).toMatch(/^Can't read .*config\.json \(EISDIR\)/);
  });

  it('reads a config.json that is JSON but no object as empty, and says so', () => {
    for (const text of ['null', '[]', '42']) {
      const odd = mkdtempSync(join(tmpdir(), 'tobos-cli-'));
      mkdirSync(join(odd, 'tobos'));
      writeFileSync(join(odd, 'tobos', 'config.json'), text);
      const whoami = spawnSync('node', [main, 'whoami', '--json'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          XDG_CONFIG_HOME: odd,
          TOBOS_SERVER: 'http://127.0.0.1:9',
          TOBOS_TOKEN: '',
        },
      });
      expect(whoami.status, text).toBe(3);
      expect(whoami.stderr, text).toContain("isn't a JSON object");
    }
  });
});
