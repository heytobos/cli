import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, relative, resolve } from 'node:path';
import type { Problem } from '@tobos/deck';
import { formatProblems } from '@tobos/deck/format-problems';
import { versionName } from '@tobos/deck/version-name';
import { api, request, VERSION } from './api.ts';
import { forget, save, settings, storedLogin } from './config.ts';
import {
  baseOfClone,
  changesOf,
  copyFiles,
  fitsFolder,
  findCopy,
  parseId,
  pulledBefore,
  pullInto,
  requireCopy,
  writeBase,
  writeCopy,
  type Base,
  type Copy,
  type FollowAsked,
  type Followed,
  type Published,
} from './copy.ts';
import { sizeNote } from './media.ts';
import { toolName } from './tool.ts';
import { openUrl } from './open-url.ts';
import { CliError, EXIT, type Output } from './out.ts';
import { writeFormatGuide } from './format.ts';
import { install, SKILL_NAMES } from './skill.ts';

export interface Args {
  positionals: string[];
  values: Record<string, string | boolean | string[] | undefined>;
}

/** A folder shared with the person: `new --folder <id>` makes a deck there. */
interface SharedFolder {
  id: string;
  name: string;
  owner: string;
  role: 'editor' | 'presenter' | 'viewer';
  /** An editor who views meanwhile: its owner has no Tobos Pro now. */
  paused?: boolean;
  folders: { id: string; path: string }[];
  decks: { id: string; title: string; folder: string }[];
}

interface DeckInfo {
  id: string;
  title: string;
  role?: 'owner' | 'editor' | 'presenter' | 'viewer';
  owner?: string;
  /** Beyond the decks its owner's plan keeps editable: no pushes. */
  viewOnly?: boolean;
  /** Made by `new` where the plan kept no more editable: the deck that is frozen now. */
  madeViewOnly?: { id: string; title: string; note: string };
  /** Its folder's path from the root, in the drive `where` names: of decks in the person's drives. */
  folder?: string;
  rev: string | null;
  url: string;
  /** Null while it is off. */
  shareLink?: string | null;
  scenes: { id: string; beats: string[] }[];
  outline?: Outline;
  theme?: boolean;
  /** A theme new decks in its workspace follow unless they name another. */
  default?: boolean;
  warning?: string;
  /**
   * The drive it is in, of the person's: `My drive in Acme`, `Sales in Acme`; for `new`, with who
   * reaches it there.
   */
  where?: string;
  /** In `ls`, the id of the drive `where` names, of `drives`. */
  driveId?: string;
  /** Made by `new --theme-from`: the deck that follows the new theme now. */
  followed?: string;
  /** Open comments from the deck’s editors. */
  commentCount?: number;
}

/** A scene of the outline: its id is its file's name. */
type OutlineScene = { id: string; title: string; hidden?: true };

/** A deck's outline: its `scenes` in order, or every scene in one of its `chapters`. */
interface Outline {
  version: number;
  title: string;
  chapters?: { id: string; title: string; scenes: OutlineScene[] }[];
  scenes?: OutlineScene[];
  unplaced: string[];
}

// ─── Account ────────────────────────────────────────────────────────────────

const LOGIN_WAIT_MS = 90_000;

/** What the server gives a device to connect with (RFC 8628). */
interface DeviceStart {
  device_code: string;
  user_code: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

/**
 * Connect this machine to the person's account: they approve it in a browser, at the address this
 * prints. It, or the next `tobos login`, waits for their answer on the same code, so an agent
 * whose commands time out keeps one address to give the person. `--ref`: where their visit to
 * tobos.ai came from, which the server keeps as the source of an account the login makes.
 */
export async function login(out: Output, args: Args) {
  const server = ((args.values.server as string) || settings().server).replace(/\/$/, '');
  const kept = settings().device;
  const ref = typeof args.values.ref === 'string' && args.values.ref ? args.values.ref : undefined;
  // A login to this server that still works stays: another approval would be another grant, and
  // Connections would list this machine twice.
  const held = storedLogin();
  const before = held.server === server ? held.token : undefined;
  const working = before && (await emailOf(server, before));
  if (working) {
    if (kept) save({ device: undefined });
    out.result({ email: working, server, already: true }, () =>
      [
        `Logged in as ${working} already.`,
        'To log in as someone else, run `tobos logout` first.',
      ].join(' '),
    );
    return;
  }
  let device =
    kept && kept.server === server && Date.parse(kept.expires) > Date.now() ? kept : undefined;
  // A ref given only to the login that waits goes with its polls too.
  if (device && ref && device.ref !== ref) save({ device: (device = { ...device, ref }) });
  let opened = false;
  if (!device) {
    const started = await api<DeviceStart>('/oauth/device', {
      anonymous: true,
      server,
      body: { label: `${toolName()} on ${hostname()}` },
    });
    device = {
      server,
      deviceCode: started.device_code,
      userCode: started.user_code,
      url: started.verification_uri_complete,
      interval: started.interval,
      expires: new Date(Date.now() + started.expires_in * 1000).toISOString(),
      ...(ref ? { ref } : {}),
    };
    save({ server, device });
    // A login to another server dropped the token held for the last, once this one answered: no
    // one can use it now, so it ends on its server too.
    if (held.token && held.server !== server) await revoke(held.server, held.token);
    opened = await openUrl(device.url);
    if (!opened) {
      out.result(
        { waiting: true, url: device.url, code: device.userCode, next: 'tobos login' },
        () =>
          `Give the person this address, to open where they like, a phone too: they log in there and approve this machine (a first login signs them up, and accepts https://tobos.ai/terms).\n\n  ${device!.url}\n\nThe page shows the code ${device!.userCode}. Once they approved it, run \`tobos login\` again.`,
      );
      process.exitCode = EXIT.auth;
      return;
    }
    out.note(`Opened ${device.url} in the browser: approve the code ${device.userCode} there.`);
  }
  const token = await waitForApproval(device, (m) => out.note(m));
  if (!token) {
    out.result({ waiting: true, url: device.url, code: device.userCode, next: 'tobos login' }, () =>
      [
        `Not approved yet. The person approves this machine at\n\n  ${device!.url}`,
        `where the page shows the code ${device!.userCode}. Then run \`tobos login\` again.`,
      ].join('\n\n'),
    );
    process.exitCode = EXIT.auth;
    return;
  }
  save({ server, token, device: undefined });
  // The token this one replaces, which nothing here holds any more, ends on the server.
  if (before && before !== token) await revoke(server, before);
  const me = await api<{ email: string }>('/api/me', { server, token });
  out.result({ email: me.email, server }, () => `Logged in as ${me.email}.`);
}

/** Whose `token` is at `server`, or undefined where it doesn't work there, or can't be asked. */
async function emailOf(server: string, token: string): Promise<string | undefined> {
  try {
    const me = await api<{ email?: string }>('/api/me', { server, token, timeoutMs: 10_000 });
    return me.email || undefined;
  } catch {
    return undefined;
  }
}

/** End `token` at `server`, as `tobos logout` does: best effort, as it may have ended already. */
async function revoke(server: string, token: string) {
  try {
    await api('/api/logout', { method: 'POST', body: {}, server, token, timeoutMs: 10_000 });
  } catch {
    // Ended already, or the server out of reach: it ends by itself once long unused.
  }
}

/**
 * The grant for `device` once the person approved it; undefined if they haven't within
 * LOGIN_WAIT_MS. A CliError if they said no, or the code expired, which starts over.
 */
async function waitForApproval(
  device: NonNullable<ReturnType<typeof settings>['device']>,
  note: (m: string) => void,
): Promise<string | undefined> {
  const until = Date.now() + LOGIN_WAIT_MS;
  let interval = device.interval * 1000;
  note(`waiting for the person to approve ${device.userCode}…`);
  while (Date.now() < until) {
    const response = await request('/oauth/token', {
      anonymous: true,
      server: device.server,
      body: {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: device.deviceCode,
        ...(device.ref ? { ref: device.ref } : {}),
      },
    });
    const answer = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };
    if (answer.access_token) return answer.access_token;
    if (answer.error === 'slow_down') interval += 5000;
    else if (answer.error === 'access_denied') {
      save({ device: undefined });
      throw new CliError('The person chose not to connect this machine.', EXIT.auth);
    } else if (answer.error === 'expired_token' || answer.error === 'invalid_grant') {
      save({ device: undefined });
      throw new CliError(
        'The code expired before the person approved it. Run `tobos login` again for a new one.',
        EXIT.auth,
      );
    } else if (answer.error !== 'authorization_pending')
      // Not the server's answer, a proxy's during a release say: the code may still be approved.
      throw new CliError(
        `${device.server} answered ${response.status} rather than whether the person approved. Run \`tobos login\` again: it waits on the same code.`,
      );
    await new Promise((done) => setTimeout(done, interval));
  }
  return undefined;
}

export async function logout(out: Output) {
  let revoked = false;
  if (settings().token)
    try {
      await api('/api/logout', { method: 'POST', body: {} });
      revoked = true;
    } catch (error) {
      out.note(`(couldn't revoke the token on the server: ${(error as Error).message})`, true);
    }
  forget();
  out.result({ loggedOut: true, revoked }, () =>
    revoked
      ? 'Logged out. The token no longer works anywhere.'
      : 'Logged out on this machine; the server still knows the token.',
  );
}

const APP_NAMES: Record<string, string> = { present: 'Tobos Present', mail: 'Tobos Mail' };

export async function whoami(out: Output) {
  const me = await api<{ email: string; apps?: string[] }>('/api/me');
  const { server } = settings();
  out.result({ ...me, server }, () =>
    [
      `${me.email} on ${server}`,
      me.apps &&
        `Uses ${me.apps.map((app) => APP_NAMES[app] ?? app).join(' and ') || 'no app'}; the person chooses which at ${server}/connections.`,
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

function aboutDeck(d: DeckInfo): string {
  const can = d.theme
    ? ({ editor: 'you edit', presenter: 'you use', viewer: 'you view' } as const)
    : ({ editor: 'you edit', presenter: 'you present', viewer: 'you view' } as const);
  const notes = [
    d.role && d.role !== 'owner' && `${d.owner ?? 'someone else'}’s, ${can[d.role]}`,
    d.viewOnly && 'Frozen: no pushes',
    d.default && 'the default: new decks in its workspace follow it',
  ].filter(Boolean);
  return notes.length ? `  (${notes.join('; ')})` : '';
}

/** A deck's share link as `ls` and `open` say it, or that it is off; nothing if undefined. */
function linkLine(shareLink: string | null | undefined): string {
  if (shareLink === undefined) return '';
  return shareLink
    ? `\n      share link, for people without an account: ${shareLink}`
    : '\n      share link: off (the person turns it on under Share, on the deck’s page)';
}

// ─── Folders ────────────────────────────────────────────────────────────────

const inFolder = (path: string) => (path === '/' ? '' : `${path}/`);

/** A drive the person is in, with every folder in it, as `ls` lists it. */
interface ListedDrive {
  id: string;
  where: string;
  workspace: string;
  drive: string;
  folders: { path: string; shareLink: string | null }[];
}

/** A folder's link as `ls` says it, in a deck's words, or that it is off. */
const folderLinkLine = (shareLink: string | null) =>
  shareLink
    ? linkLine(shareLink)
    : '\n      share link: off (the person turns it on under the folder’s Share, in Tobos)';

type Entry =
  | { kind: 'folder'; name: string; path: string }
  | { kind: 'deck'; id: string; title: string; shortcut?: true; owner?: string };

/** The decks the person can work on; with a path, what that folder of their drive holds. */
export async function ls(out: Output, args: Args) {
  const path = args.positionals[0];
  if (path !== undefined) {
    const listed = await api<{ path: string; entries: Entry[] }>(
      `/api/decks?${new URLSearchParams({ path })}`,
    );
    out.result(listed, () =>
      listed.entries.length === 0
        ? `${listed.path} is empty.`
        : listed.entries
            .map((e) =>
              e.kind === 'folder'
                ? `${e.name}/`
                : `${e.id}  ${e.title}${e.shortcut ? `  (a shortcut: ${e.owner}'s deck)` : ''}`,
            )
            .join('\n'),
    );
    return;
  }
  const {
    decks,
    themes = [],
    drives,
    sharedFolders = [],
  } = await api<{
    decks: DeckInfo[];
    themes?: DeckInfo[];
    drives: ListedDrive[];
    sharedFolders?: SharedFolder[];
  }>('/api/decks');
  const line = (d: DeckInfo) =>
    `${d.id}  ${inFolder(d.folder ?? '/')}${d.title}${aboutDeck(d)}${linkLine(d.shareLink)}`;
  // Each drive with its folders, then its decks, an empty one said; decks of no drive of the
  // person's apart, under a heading only when there are some.
  // By the drive's id, as two workspaces may share a name.
  const shared = decks.filter((d) => !drives.some((drive) => d.driveId === drive.id));
  const grouped = [
    ...drives.map((drive) => {
      const lines = [
        ...drive.folders.map((f) => `${f.path}/${folderLinkLine(f.shareLink)}`),
        ...decks.filter((d) => d.driveId === drive.id).map(line),
      ];
      return `${drive.where}\n${lines.length ? lines.join('\n') : 'No decks or folders yet.'}`;
    }),
    ...(shared.length ? [`Decks shared with you\n${shared.map(line).join('\n')}`] : []),
  ].join('\n\n');
  out.result({ decks, themes, drives, sharedFolders }, () =>
    [
      decks.length === 0
        ? `No decks yet. \`tobos new "Title"\` starts one.${grouped ? '\n' : ''}`
        : '',
      grouped,
      themes.length
        ? `\nThemes (\`tobos new "Title" --theme <name>\` starts a deck that follows one)\n${themes.map((d) => `${d.id}  ${d.title}${aboutDeck({ ...d, theme: true })}`).join('\n')}`
        : '',
      sharedFolders.length
        ? `\nFolders shared with you\n${sharedFolders
            .map((f) =>
              [
                `${f.id}  ${f.name}/  (${f.owner}'s, ${f.role === 'editor' ? 'you can edit' : f.role === 'presenter' ? 'you can present' : f.paused ? 'you can view: editing waits for its owner’s Tobos Pro' : 'you can view'})`,
                ...f.folders.map((sub) => `${sub.id}  ${f.name}${sub.path}/`),
              ].join('\n'),
            )
            .join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

/** A move to another drive, as the server answers it. */
type HandedOver = {
  to: string;
  decks: string[];
  seats: { email: string; seat: 'given' | 'asked' }[];
  unshared: number;
  shortcutsDropped: number;
  themeKept: boolean;
};

/** A dry move, as the server answers it: the question the home page asks before it, and seats. */
type MoveDry = {
  dry: true;
  to: string;
  decks: string[];
  seats: { email: string; seat: 'given' | 'asked' }[];
  question: { title: string; lines: string[] } | null;
  /** The workspace's other shared drives the person adds decks to. */
  drives?: string[];
};

/**
 * Moves decks (by id or title) and folders (by path, which starts with `/`) into the folder named
 * last, made if there is none. With --name, the one folder named is renamed where it is. With
 * --workspace, moves them all to that workspace's drive --drive (its My drive without), from
 * Personal, which hands them over, or from its drive --from; with --dry, says what that changes.
 */
export async function mv(out: Output, args: Args) {
  const { workspace, drive, from, dry } = args.values;
  const seats = args.values.seat;
  if (typeof workspace === 'string') {
    const named = args.positionals;
    if (!named.length || args.values.name !== undefined)
      throw new CliError(
        'What goes to the workspace? `tobos mv <deck or /folder>… --workspace <name> [--drive <name>] [--from <drive>]`: decks by id or title, folders by path, from Personal or from the drive --from names there.',
      );
    if (from !== undefined && seats !== undefined)
      throw new CliError(
        '--seat goes with a move from Personal: a move between drives seats no one.',
      );
    const body = {
      decks: named.filter((name) => !name.startsWith('/')),
      folders: named.filter((name) => name.startsWith('/')),
      workspace,
      drive,
      from,
      seats: Array.isArray(seats) ? seats : [],
      ...(dry && { dry: true }),
    };
    // A server from before --from and --dry would ignore them and hand over from Personal, for
    // good: they go to an address it hasn't, whose 404 is its page for that, not an API's answer.
    const asked = <T>() =>
      dry || from !== undefined
        ? api<T>('/api/drive/move/drive', { body }).catch((error: unknown) => {
            if (
              error instanceof CliError &&
              error.extra.status === 404 &&
              /^\s*</.test(error.message)
            )
              throw new CliError(
                "This Tobos server can't do --from or --dry yet: nothing moved. Try again once it updates.",
              );
            throw error;
          })
        : api<T>('/api/drive/move', { body });
    if (dry) {
      const said = await asked<MoveDry>();
      out.result(said, () => dryText(said, from === undefined));
      return;
    }
    const done = await asked<HandedOver>();
    out.result(done, () => handedOverText(named.length, done, from === undefined));
    return;
  }
  if (drive !== undefined || seats !== undefined || from !== undefined || dry !== undefined)
    throw new CliError(
      '--drive, --from, --seat and --dry go with --workspace, for a move to another drive.',
    );
  const name = args.values.name;
  if (typeof name === 'string') {
    const [folder, ...more] = args.positionals;
    if (!folder?.startsWith('/') || more.length)
      throw new CliError(
        '--name renames one folder where it is: `tobos mv </folder> --name <name>`, the folder by its path.',
      );
    const renamed = await api<{ to: string }>('/api/drive/move', {
      body: { folders: [folder], name },
    });
    out.result(renamed, () => `Renamed ${folder} to ${renamed.to}.`);
    return;
  }
  const named = args.positionals.slice(0, -1);
  const to = args.positionals.at(-1);
  if (!to || named.length === 0)
    throw new CliError(
      'What goes where? `tobos mv <deck or /folder>… <folder>`: decks by id or title, folders by path. `tobos mkdir </path>` makes an empty folder.',
    );
  const moved = await api<{ to: string }>('/api/drive/move', {
    body: {
      decks: named.filter((name) => !name.startsWith('/')),
      folders: named.filter((name) => name.startsWith('/')),
      to,
    },
  });
  out.result(moved, () => `Moved ${plural(named.length, 'item')} into ${moved.to}.`);
}

/**
 * What a dry move would change, in lines: the home page's question before it, word for word, and
 * how to make it, as nothing moved.
 */
function dryText(said: MoveDry, handover: boolean): string {
  const seats = said.seats.map((s) => `--seat ${s.email}`).join(' ');
  return [
    said.question?.title ?? `Move ${plural(said.decks.length, 'deck')} to ${said.to}.`,
    ...(said.question?.lines.map((line) => `- ${line}`) ?? [
      '- Tobos asks nothing before this move on the web.',
    ]),
    ...(said.drives?.length
      ? [`Its other shared drives you add decks to (--drive <name>): ${said.drives.join(', ')}.`]
      : []),
    `Nothing moved. ${handover && seats ? `Once the person says yes, run it again without --dry, with ${seats}.` : 'Once the person says yes, run it again without --dry.'}`,
  ].join('\n');
}

/** What a move did, in lines: where, who got a seat or has one asked, and what it took. */
function handedOverText(items: number, done: HandedOver, handover: boolean): string {
  const given = done.seats.filter((s) => s.seat === 'given').map((s) => s.email);
  const asked = done.seats.filter((s) => s.seat === 'asked').map((s) => s.email);
  return [
    `Moved ${plural(items, 'item')} (${plural(done.decks.length, 'deck')}) to ${done.to}.${handover ? " They can't be moved back to Personal." : ''}`,
    given.length && `Given a seat: ${given.join(', ')}.`,
    asked.length && `A seat asked of the admins, viewing until then: ${asked.join(', ')}.`,
    done.unshared &&
      `${plural(done.unshared, 'folder')} that ${done.unshared === 1 ? 'was' : 'were'} shared with people ${done.unshared === 1 ? 'is' : 'are'} no longer; folder links stay on.`,
    done.shortcutsDropped &&
      `${plural(done.shortcutsDropped, 'shortcut')} to decks shared with you taken away: a shared drive holds none. They stay in Shared with me.`,
    done.themeKept && 'A deck still follows your Personal theme, as it was saved while it moved.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Makes an empty folder, with the folders on its path: `move` with nothing to move. */
export async function mkdir(out: Output, args: Args) {
  const [path, ...more] = args.positionals;
  if (!path || more.length)
    throw new CliError('Which folder? `tobos mkdir </path>`, such as /Courses/AI 101.');
  const made = await api<{ to: string }>('/api/drive/move', { body: { to: path } });
  out.result(made, () => `Made ${made.to}.`);
}

// ─── Working copies ─────────────────────────────────────────────────────────

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** The comments a deck has, for its AI to read. */
const saidComments = (n: number) =>
  `${n === 1 ? 'A comment' : `${n} comments`} from the deck’s editors: \`tobos comments\` reads them.`;

/**
 * `tobos pull`: the working copy into step with the deck's latest version, merging what both
 * changed. With an id, a new copy of that deck; in a git clone, once, which makes it a copy.
 */
export async function pull(out: Output, args: Args) {
  const given = args.positionals[0];
  const note = (m: string) => out.note(m);
  if (given) {
    const id = parseId(given);
    const info = await api<DeckInfo>(`/api/decks/${id}`);
    const dir = resolve(args.positionals[1] ?? id);
    if (existsSync(dir)) throw new CliError(`${dir} already exists.`);
    await pullCopy(out, info, dir);
    out.result(
      { ...info, dir },
      () =>
        `Pulled ${info.title} into ${relative(process.cwd(), dir) || '.'}.\nRead AGENTS.md there first. Preview: ${info.url}${
          info.commentCount ? `\n${saidComments(info.commentCount)}` : ''
        }`,
    );
    return;
  }
  const found = findCopy();
  if (!found) throw new CliError('Not in a deck. `tobos pull <id>` makes a copy of one.');
  const base = found.base ?? (await baseOfClone(found.root));
  sayPulledBefore(out, { root: found.root, base });
  const pulled = await pullInto(found.root, base.deck, base.server, base, {
    note,
    clone: !found.base,
  });
  sayNotPulled(out, pulled.leftOut);
  await writeFormatGuide(found.root, base.server);
  const { page, commentCount } = await pageChanges(out, found.root, base, pulled.rev);
  out.result({ id: base.deck, ...pulled, page, ...(commentCount ? { commentCount } : {}) }, () =>
    [
      `In step with the server (${pulled.rev?.slice(0, 7) ?? 'no version yet'}): ${plural(pulled.changed.length, 'file')} changed.`,
      saidPage(page),
      commentCount ? saidComments(commentCount) : '',
      pulled.conflicts.length
        ? `${plural(pulled.conflicts.length, 'conflict')}, between <<<<<<< and >>>>>>> in each: resolve them, then push.\n${pulled.conflicts.join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  if (pulled.conflicts.length) process.exitCode = EXIT.conflict;
}

interface PageChange {
  message: string;
  author: string | null;
}

/**
 * What changed after the copy's base that it didn't make, up to `until`, oldest first. If the
 * server can't say now, a warning and none: the files are what count. With them the deck's page
 * (`url`), on Present's origin, which isn't the one the CLI talks to.
 */
async function pageChanges(
  out: Output,
  root: string,
  base: Pick<Base, 'deck' | 'server' | 'rev' | 'outline'>,
  until: string | null = null,
): Promise<{ page: PageChange[]; url?: string; commentCount?: number }> {
  const { deck, server, rev: since } = base;
  if (!since) return { page: [] };
  const range = new URLSearchParams({
    since,
    ...(until ? { until } : {}),
    ...(base.outline === undefined ? {} : { outline: String(base.outline) }),
  });
  try {
    const answer = await api<
      DeckInfo & {
        pushes: { message: string | null; author: string | null; door: string | null }[];
        outlineChanges?: { message: string; author: string | null; door: string | null }[];
      }
    >(`/api/decks/${deck}?${range}`, { server });
    if (answer.outline) keepOutlineVersion(root, answer.outline.version);
    const page = [
      ...answer.pushes
        .filter((p) => p.door === 'browser' || p.door === 'tobos')
        .map((p) => ({ message: p.message ?? 'Changed', author: p.author ?? p.door })),
      ...(answer.outlineChanges ?? []).map((c) => ({
        message: c.message,
        author: c.author ?? c.door,
      })),
    ];
    return {
      page,
      ...(answer.url ? { url: answer.url } : {}),
      ...(answer.commentCount ? { commentCount: answer.commentCount } : {}),
    };
  } catch (error) {
    out.note(
      `Couldn't ask what changed on the deck's page since ${since.slice(0, 7)}: its versions say. (${(error as Error).message})`,
      true,
    );
    return { page: [] };
  }
}

function keepOutlineVersion(root: string, version: number) {
  const found = findCopy(root);
  if (found?.base && found.root === root) writeBase(root, { ...found.base, outline: version });
}

/** Those changes, said: a scene renamed there keeps its slide's heading, the agent's to change. */
const saidPage = (changes: PageChange[]) =>
  changes.length
    ? [
        'Changed meanwhile, on the deck’s page or by Tobos (`tobos outline` shows the outline):',
        ...changes.map((c) => `  ${c.message}${c.author ? ` (${c.author})` : ''}`),
        // As the history says it (arrangedMessage): “Renamed “…” to …”, or after a “; ”.
        changes.some((c) => /(^|; )renamed “/i.test(c.message))
          ? "A scene renamed there keeps its slide's own heading: change that to match."
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

/** Which files, why, and what to do. Said with --json too; the first ten, as there may be thousands. */
function sayLeftOut(out: Output, where: string, paths: string[], how = '') {
  const say = (list: string[], why: string) => {
    const more = list.length > 10 ? ` and ${list.length - 10} more` : '';
    if (list.length)
      out.note(`Left out of ${where}: ${JSON.stringify(list.slice(0, 10))}${more}. ${why}`, true);
  };
  const dotted = (path: string) => /(?:^|\/)\./.test(path);
  say(
    paths.filter(dotted),
    'Tools follow a file whose name starts with a dot, so none travels with a deck: your own stay as they are, on this computer.',
  );
  say(
    paths.filter(fitsFolder),
    `At a deck's top, a tool may load a file by its name: to share it, move it into a folder, such as data/ or notes/, and change what imports it.${how}`,
  );
  say(
    paths.filter((path) => !dotted(path) && !fitsFolder(path)),
    `A tool may load or run a file of such a name in any folder: to share it, rename it, as chart.config.ts to chart-config.ts or package.json to packages.json, and change what imports it.${how}`,
  );
}

const sayNotPulled = (out: Output, paths: string[]) =>
  sayLeftOut(
    out,
    'this copy, still in the deck',
    paths,
    ' Until then this copy can’t change it; an AI in a chat connected to Tobos can.',
  );

/** Said before the copy's base is written anew, which then forgets where these came from. */
function sayPulledBefore(out: Output, copy: Copy) {
  const paths = pulledBefore(copy);
  if (paths.length)
    out.note(
      `These came with the deck: ${JSON.stringify(paths.slice(0, 10))}${paths.length > 10 ? ` and ${paths.length - 10} more` : ''}. An older CLI pulled them, and tools may follow or run them: keep only what you trust.`,
      true,
    );
}

/** The copy's changes, with what a push leaves out said. */
function changesSaid(out: Output, copy: Copy) {
  const skipped: string[] = [];
  const changes = changesOf(copy, (path) => skipped.push(path));
  sayLeftOut(out, 'this push', skipped);
  sayPulledBefore(out, copy);
  return changes;
}

async function pullCopy(out: Output, info: DeckInfo, dir: string) {
  const { server } = settings();
  out.note(`pulling ${info.title} into ${dir}`);
  const { leftOut } = await pullInto(dir, info.id, server, undefined, { note: (m) => out.note(m) });
  sayNotPulled(out, leftOut);
  if (info.outline) keepOutlineVersion(dir, info.outline.version);
  await writeFormatGuide(dir, server);
}

/**
 * A new deck, following a theme (the person's default unless `--theme` names one); with
 * `--theme-from`, a theme made from a deck instead. Pulled into a folder of its own, unless
 * `--no-pull`. `--from` works for one release, with the server's warning.
 */
export async function create(out: Output, args: Args) {
  const title = args.positionals.join(' ').trim();
  if (!title) throw new CliError('What is it called? `tobos new "My talk"`.');
  // A folder given is checked first: a deck made and then refused here would be made again.
  if (
    !args.values['no-pull'] &&
    typeof args.values.dir === 'string' &&
    existsSync(resolve(args.values.dir))
  )
    throw new CliError(`${resolve(args.values.dir)} already exists.`);
  const info = await api<DeckInfo>('/api/decks', {
    body: {
      title,
      theme: args.values.theme,
      themeFrom: args.values['theme-from'],
      from: args.values.from,
      folder: args.values.folder,
      workspace: args.values.workspace,
      drive: args.values.drive,
    },
  });
  if (info.warning) out.note(info.warning, true);
  let dir: string | undefined;
  if (!args.values['no-pull']) {
    dir = resolve((args.values.dir as string) ?? info.id);
    if (existsSync(dir)) throw new CliError(`${dir} already exists.`);
    await pullCopy(out, info, dir);
  }
  out.result({ ...info, dir: dir ?? null }, () =>
    [
      `Created ${info.theme ? 'the theme ' : ''}${info.title}: ${info.url}`,
      info.where ? `In ${info.where}.` : '',
      info.followed ? `${info.followed} follows it now.` : '',
      info.madeViewOnly ? info.madeViewOnly.note : '',
      dir ? `Pulled into ${relative(process.cwd(), dir) || '.'}. Read AGENTS.md there first.` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

// ─── Check and push ─────────────────────────────────────────────────────────

function problemSummary(problems: Problem[]) {
  const errors = problems.filter((p) => p.severity === 'error').length;
  return { errors, warnings: problems.length - errors };
}

function noteSizes(out: Output, root: string, paths: string[]) {
  for (const path of paths.filter((p) => p.startsWith('media/'))) {
    const file = join(root, ...path.split('/'));
    if (!existsSync(file)) continue;
    const note = sizeNote(path.slice('media/'.length), statSync(file).size);
    if (note) out.note(note, true);
  }
}

/** `tobos check`: the server's check of the copy's changes, written dry: nothing lands. */
export async function check(out: Output, args: Args) {
  const copy = requireCopy(args.positionals[0]);
  const started = performance.now();
  const follow = followAsked(args);
  // Unchanged, there is nothing to ask: the version pulled passed the check when it landed.
  const unchanged = changesSaid(out, copy).length === 0 && !follow;
  const written: { problems: unknown[]; refused?: boolean; rev?: string; followed?: Followed } =
    unchanged
      ? { problems: [] }
      : await writeCopy(copy, 'Checked', {
          dry: true,
          note: (m) => out.note(m),
          ...(follow ? { with: { follow } } : {}),
        }).catch((error: unknown) => {
          // The check's errors are its answer, not a failure of the command.
          if (error instanceof CliError && error.exit === EXIT.problems)
            return {
              problems: (error.extra.problems ?? []) as Problem[],
              refused: true,
              followed: error.extra.followed as Followed | undefined,
            };
          throw error;
        });
  const problems = written.problems as Problem[];
  const { errors, warnings } = problemSummary(problems);
  const ms = Math.round(performance.now() - started);
  const followed = written.followed;
  if (follow && followed) remember(copy.root, follow.theme, followed, copy.base.rev);
  out.result(
    {
      ok: errors === 0,
      changed: !unchanged,
      errors,
      warnings,
      problems,
      ms,
      ...(followed ? { followed, ...(errors === 0 ? { preview: written.rev } : {}) } : {}),
    },
    () =>
      [
        unchanged
          ? 'Nothing changed in the copy: the version it is of passed the check when it landed.'
          : '',
        followed ? saidFollowed(followed, errors === 0 ? written.rev : undefined) : '',
        formatProblems(problems),
        errors === 0
          ? unchanged
            ? ''
            : `✓ The check takes it${warnings ? `, with ${plural(warnings, 'warning')}` : ''} (${ms} ms)`
          : `✗ ${plural(errors, 'error')}${warnings ? `, ${plural(warnings, 'warning')}` : ''}`,
      ]
        .filter(Boolean)
        .join('\n'),
  );
  if (errors > 0) process.exitCode = EXIT.problems;
}

/** Writes the copy's changes as one version; the copy then takes it, with what it merged in. */
async function pushCopy(
  out: Output,
  copy: Copy,
  message?: string,
  more: { publish?: string; follow?: FollowAsked } = {},
) {
  const changes = changesSaid(out, copy);
  if (changes.length === 0 && more.publish === undefined && more.follow === undefined)
    return { pushed: false as const, rev: copy.base.rev, uploaded: [], page: [] as PageChange[] };
  noteSizes(
    out,
    copy.root,
    changes.filter((c) => c.hash).map((c) => c.path),
  );
  for (const { path, hash } of changes) out.note(`  ${hash ? '' : 'deleted '}${path}`);
  out.note('pushing…');
  const written = await writeCopy(
    copy,
    message || (changes.length ? 'Update the deck' : 'Publish'),
    {
      note: (m) => out.note(m),
      with: more,
    },
  );
  // Taken on what was just sent as the base, so nothing is merged twice.
  try {
    await pullInto(
      copy.root,
      copy.base.deck,
      copy.base.server,
      { ...copy.base, files: Object.fromEntries(copyFiles(copy.root)) },
      { note: (m) => out.note(m) },
    );
  } catch (error) {
    out.note(
      `Pushed, but the copy couldn't take the version it made: run \`tobos pull\`. (${(error as Error).message})`,
      true,
    );
  }
  return {
    pushed: true as const,
    rev: written.rev,
    uploaded: written.uploaded,
    problems: written.problems,
    ...(written.published ? { published: written.published } : {}),
    ...(written.followed ? { followed: written.followed } : {}),
    ...(written.update ? { update: written.update } : {}),
    ...(await pageChanges(out, copy.root, copy.base, written.rev)),
  };
}

export async function push(out: Output, args: Args) {
  const copy = requireCopy();
  const publish = args.values.publish;
  if (publish !== undefined && (typeof publish !== 'string' || !publish.trim()))
    throw new CliError('--publish takes a one-line note: `tobos push --publish "New logo"`.');
  const sent = changesOf(copy).length;
  const follow = compared(copy.root, copy.base.rev, followAsked(args));
  const pushed = await pushCopy(out, copy, args.values.message as string | undefined, {
    ...(typeof publish === 'string' ? { publish } : {}),
    ...(follow ? { follow } : {}),
  });
  // Nothing to push, the page may still have changed since the copy's version: pull takes it.
  const result = pushed.pushed
    ? pushed
    : { ...pushed, ...(await pageChanges(out, copy.root, copy.base)) };
  // The page the server names, on Present's origin; the one the CLI talks to while it doesn't say.
  const url = ('url' in result && result.url) || `${copy.base.server}/${copy.base.deck}`;
  const published = 'published' in result ? result.published : undefined;
  const followed = 'followed' in result ? result.followed : undefined;
  if (followed) rmSync(join(copy.root, COMPARED), { force: true });
  const update = 'update' in result ? result.update : undefined;
  out.result({ ...result, url }, () =>
    [
      result.pushed
        ? sent
          ? `✓ Pushed ${result.rev?.slice(0, 7)}${result.uploaded.length ? ` with ${plural(result.uploaded.length, 'media file')}` : ''}. Live at ${url}`
          : ''
        : result.page.length
          ? `Nothing to push, but the deck changed since this copy's version: run \`tobos pull\`. Live at ${url}`
          : `Nothing to push: the copy has no changes of its own. Live at ${url}`,
      result.pushed ? formatProblems(result.problems as Problem[]) : '',
      published ? `✓ Published ${saidPublished(published)}` : '',
      followed ? saidFollowed(followed) : '',
      // Once, after the task: the person decides, having seen the comparison.
      update
        ? `${update.theme}, this deck's theme, has a newer version (${update.version.slice(0, 7)}): ${update.notes.join('; ')}. Tell the person once, after this task, with ${update.url}, where they compare it and update; \`tobos check --follow "${update.theme}"\` makes the comparison here.`
        : '',
      saidPage(result.page),
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

/** Where a copy keeps its last comparison with a theme (`check --follow`), for `push --follow`. */
const COMPARED = join('.tobos', 'follow.json');

function remember(root: string, named: string, followed: Followed, base: string | null) {
  mkdirSync(join(root, '.tobos'), { recursive: true });
  writeFileSync(
    join(root, COMPARED),
    JSON.stringify({
      named,
      theme: followed.theme,
      base,
      version: followed.version,
      outline: followed.outline,
    }) + '\n',
  );
}

/**
 * `push --follow` of the theme `check --follow` named, with no `--version`, accepts the version
 * and outline that were compared, and is refused if either moved on since.
 */
function compared(
  root: string,
  base: string | null,
  follow: FollowAsked | undefined,
): FollowAsked | undefined {
  if (!follow || follow.version !== undefined) return follow;
  let kept: {
    named?: string;
    theme?: string;
    base?: string | null;
    version?: string;
    outline?: number;
  } = {};
  try {
    kept = JSON.parse(readFileSync(join(root, COMPARED), 'utf8'));
  } catch {
    return follow;
  }
  const same = kept.named === follow.theme || kept.theme === follow.theme;
  if (!same || !kept.version || kept.outline === undefined) return follow;
  // The deck changed since it was compared, by a pull or a push: what it would land isn't that.
  if (kept.base !== base)
    throw new CliError(
      `The deck changed since \`tobos check --follow ${follow.theme}\` compared it: compare again, then push.`,
    );
  return { ...follow, version: kept.version, outline: kept.outline };
}

function followAsked(args: Args): FollowAsked | undefined {
  const { follow, version } = args.values;
  if (follow === undefined) {
    if (version !== undefined) throw new CliError('--version names a version of --follow’s theme.');
    return undefined;
  }
  if (typeof follow !== 'string' || !follow.trim())
    throw new CliError(
      '--follow names a theme, by its name or id: `tobos check --follow Synthesion`.',
    );
  if (version !== undefined && (typeof version !== 'string' || !/^[0-9a-f]{7,40}$/.test(version)))
    throw new CliError(
      '--version is a version the theme published, by its hash: `--version c41e9a0`.',
    );
  return { theme: follow, ...(typeof version === 'string' ? { version } : {}) };
}

function saidFollowed(followed: Followed, preview?: string): string {
  const said = (what: string, keys: string[]) =>
    keys.length ? `\n  ${what}: ${keys.join(', ')}` : '';
  return [
    `${preview ? 'Following' : '✓ Follows'} ${followed.name} ${followed.version.slice(0, 7)}`,
    said('from the theme', [...followed.replaced, ...followed.added]),
    said('the deck’s own, kept', followed.kept),
    said('new in the theme, where the deck has its own, kept', followed.clashes),
    said('gone from the theme, removed', followed.gone),
    preview
      ? `\n  Its preview is version ${preview}: read or render it with --rev, or \`tobos push --follow ${followed.theme}\` to take it.`
      : '',
    followed.words ? `\n  ${followed.words}` : '',
  ].join('');
}

/** A theme's version as said: "Synthesion c41e9a0 · 28 November", in this machine's time zone. */
function saidPublished(published: Published): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const name = versionName(published.publishedAt, published.publishes ?? [], zone);
  return `${published.theme} ${published.rev.slice(0, 7)} · ${name}: “${published.note}”`;
}

/** Pushes what changed before a deck is shown: what you render or open is what's pushed. */
async function pushIfChanged(out: Output, id: string, message?: string) {
  const found = findCopy();
  if (!found?.base || found.base.deck !== id)
    return { pushed: false, uploaded: [] as string[], problems: [] as Problem[] };
  const { pushed, uploaded, ...rest } = await pushCopy(out, found as Copy, message);
  // The check's warnings are said here: a `check` after it finds the copy unchanged, and is silent.
  const problems = ('problems' in rest ? rest.problems : []) as Problem[];
  if (problems.length) out.note(formatProblems(problems));
  return { pushed, uploaded, problems };
}

// ─── The outline ────────────────────────────────────────────────────────────

type Op = Record<string, unknown> & { op: string };

function saidOutline(outline: Outline): string {
  let n = 0;
  const all = outline.scenes ?? (outline.chapters ?? []).flatMap((c) => c.scenes);
  const width = Math.max(0, ...all.map((s) => s.id.length));
  const scene = (s: OutlineScene, indent: string) =>
    `${indent}${String(++n).padStart(3)}  ${s.id.padEnd(width)}  ${s.title}${s.hidden ? '  (hidden)' : ''}`;
  return [
    `${outline.title}  (outline version ${outline.version})`,
    ...(outline.scenes
      ? ['  No chapters', ...outline.scenes.map((s) => scene(s, '  '))]
      : (outline.chapters ?? []).flatMap((c) => [
          `  ${c.title}  [${c.id}]`,
          ...(c.scenes.length ? [] : ['    (no scenes)']),
          ...c.scenes.map((s) => scene(s, '    ')),
        ])),
    outline.unplaced.length
      ? `Not placed, so not shown (\`tobos outline place <scene>\`): ${outline.unplaced.join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Where `--after`, `--before`, `--chapter` and `--start` say scenes go, if they say. */
function placeFrom(args: Args): Record<string, unknown> | undefined {
  const { after, before, chapter, start } = args.values;
  const given = [after, before, chapter].filter((v) => typeof v === 'string');
  if (given.length > 1)
    throw new CliError('Say where with one of --after <scene>, --before <scene>, --chapter <id>.');
  if (typeof after === 'string') return { after };
  if (typeof before === 'string') return { before };
  if (typeof chapter === 'string') return { chapter, at: start ? 'start' : 'end' };
  if (start) return { at: 'start' };
  return undefined;
}

/**
 * The operations `tobos outline <op> …` stands for. A scene placed with nowhere said goes at the
 * end of the last chapter, or of a deck with none.
 */
function opsFrom(args: Args): Op[] {
  const [what, ...rest] = args.positionals;
  const need = (count: number, usage: string) => {
    if (rest.length < count) throw new CliError(`\`tobos outline ${usage}\`.`);
  };
  const title = typeof args.values.title === 'string' ? args.values.title : undefined;
  switch (what) {
    case 'place':
      need(
        1,
        'place <scene> [--after s | --before s | --chapter c [--start]] [--title "T"] [--hidden]',
      );
      return rest.map((scene, i) => ({
        op: 'place',
        scene,
        ...(title && rest.length === 1 ? { title } : {}),
        ...(args.values.hidden ? { hidden: true } : {}),
        to: i === 0 ? placeFrom(args) : { after: rest[i - 1] },
      }));
    case 'move':
      need(1, 'move <scene>… (--after s | --before s | --chapter c [--start])');
      return [{ op: 'move', scenes: rest, to: placeFrom(args) }];
    case 'hide':
    case 'show':
      need(1, `${what} <scene>…`);
      return [{ op: 'hide', scenes: rest, hidden: what === 'hide' }];
    case 'rename':
      need(2, 'rename <scene> "Title"');
      return [{ op: 'rename', scene: rest[0], title: rest.slice(1).join(' ') }];
    case 'remove':
      need(1, 'remove <scene>…');
      return [{ op: 'remove', scenes: rest }];
    case 'title':
      need(1, 'title "The deck\'s title"');
      return [{ op: 'title', title: rest.join(' ') }];
    case 'chapter': {
      const [verb, id, ...words] = rest;
      const before = typeof args.values.before === 'string' ? args.values.before : null;
      if (verb === 'add' && id && words.length)
        return [{ op: 'addChapter', chapter: id, title: words.join(' '), before }];
      if (verb === 'rename' && id && words.length)
        return [{ op: 'renameChapter', chapter: id, title: words.join(' ') }];
      if (verb === 'move' && id) return [{ op: 'moveChapter', chapter: id, before }];
      if (verb === 'remove' && args.values.all && !id) return [{ op: 'removeChapters' }];
      if (verb === 'remove' && id) return [{ op: 'removeChapter', chapter: id }];
      throw new CliError(
        '`tobos outline chapter add <id> "Title" [--before c]`, `chapter rename <id> "Title"`, `chapter move <id> [--before c]` (last without), `chapter remove <id>` (an empty one), or `chapter remove --all` (every chapter, the scenes staying in order).',
      );
    }
    default:
      throw new CliError(
        `No \`tobos outline ${what}\`: place, move, hide, show, rename, remove, title or chapter. \`tobos help\` shows each.`,
      );
  }
}

/** `tobos outline`: Tobos holds the outline, so an operation changes it at once, with no build. */
export async function outline(out: Output, args: Args) {
  const id = await deckId(args);
  const server = findCopy()?.base?.server ?? settings().server;
  let read: Outline | undefined;
  const now = async () => (read ??= await api<Outline>(`/api/decks/${id}/outline`, { server }));
  if (args.positionals.length === 0) {
    const shown = await now();
    out.result({ ...shown }, () => saidOutline(shown));
    return;
  }
  const ops = opsFrom(args);
  for (const op of ops) {
    // A deck with no chapters takes its first only with every scene in it.
    if (op.op === 'addChapter' && !(await now()).chapters?.length) {
      if (op.before)
        throw new CliError('This deck has no chapters: its first goes without --before.');
      op.scenes = 'all';
    }
    if (!('to' in op) || op.to !== undefined) continue;
    const last = (await now()).chapters?.at(-1);
    op.to = last ? { chapter: last.id, at: 'end' } : { at: 'end' };
  }
  const written = await api<{ outline: Omit<Outline, 'unplaced'> }>(`/api/decks/${id}/files`, {
    server,
    body: { outline: ops },
  }).catch((error: unknown) => {
    // What it names is gone, the outline having changed meanwhile: a conflict, to read again.
    if (error instanceof CliError && error.extra.status === 409)
      throw new CliError(error.message, EXIT.conflict, error.extra);
    throw error;
  });
  const after = await api<Outline>(`/api/decks/${id}/outline`, { server });
  // Its own change isn't news to the copy's next pull, if it followed the version the copy had
  // heard of last, so no other change comes between unsaid.
  const copy = findCopy();
  if (copy?.base?.deck === id && copy.base.outline === written.outline.version - 1)
    keepOutlineVersion(copy.root, written.outline.version);
  out.result({ ...after }, () => saidOutline(after));
}

// ─── Notes and captions ─────────────────────────────────────────────────────

interface SceneTexts {
  notes: Record<string, string>;
  captions: Record<string, string>;
}

function textOf(value: unknown, option: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new CliError(`--${option} takes its text, or - for stdin.`);
  if (value !== '-') return value;
  if (process.stdin.isTTY)
    throw new CliError(`--${option} - reads the text from stdin: pipe it in.`);
  return readFileSync(0, 'utf8');
}

function saidTexts(texts: SceneTexts, outline: Outline, scene?: string): string {
  const placed = (outline.scenes ?? (outline.chapters ?? []).flatMap((c) => c.scenes)).map(
    (s) => s.id,
  );
  const ids = scene
    ? [scene]
    : [...new Set([...placed, ...Object.keys(texts.notes), ...Object.keys(texts.captions)])].filter(
        (id) => Object.hasOwn(texts.notes, id) || Object.hasOwn(texts.captions, id),
      );
  if (ids.length === 0) return 'No scene has notes or a caption yet.';
  const indented = (text: string) =>
    text
      .split('\n')
      .map((line) => (line ? `    ${line}` : ''))
      .join('\n');
  return ids
    .map((id) =>
      [
        id,
        '  Notes:',
        Object.hasOwn(texts.notes, id) ? indented(texts.notes[id]!) : '    (none)',
        '  Caption:',
        Object.hasOwn(texts.captions, id) ? indented(texts.captions[id]!) : '    (none)',
      ].join('\n'),
    )
    .join('\n\n');
}

/** `tobos notes`: Tobos holds notes and captions, so `--notes` or `--caption` needs no push. */
export async function notes(out: Output, args: Args) {
  const id = await deckId(args);
  const server = findCopy()?.base?.server ?? settings().server;
  const [scene, ...more] = args.positionals;
  if (more.length)
    throw new CliError('One scene at a time: `tobos notes <scene> --notes "…" --caption "…"`.');
  if (args.values.notes === '-' && args.values.caption === '-')
    throw new CliError('Only one of --notes and --caption reads stdin: give the other its text.');
  const said = textOf(args.values.notes, 'notes');
  const caption = textOf(args.values.caption, 'caption');
  if ((said !== undefined || caption !== undefined) && !scene)
    throw new CliError('Whose? `tobos notes <scene> --notes "…"`, the scene by its file’s name.');
  if (said !== undefined || caption !== undefined)
    await api(`/api/decks/${id}/files`, {
      server,
      body: {
        ...(said !== undefined ? { notes: { [scene!]: said } } : {}),
        ...(caption !== undefined ? { captions: { [scene!]: caption } } : {}),
      },
    });
  const [texts, outline] = await Promise.all([
    api<SceneTexts>(`/api/decks/${id}/notes`, { server }),
    api<Outline>(`/api/decks/${id}/outline`, { server }),
  ]);
  const shown = scene
    ? {
        scene,
        // Own keys only: a scene may be called `constructor`.
        notes: Object.hasOwn(texts.notes, scene) ? texts.notes[scene] : null,
        caption: Object.hasOwn(texts.captions, scene) ? texts.captions[scene] : null,
      }
    : texts;
  out.result({ ...shown }, () => saidTexts(texts, outline, scene));
}

// ─── Viewing ────────────────────────────────────────────────────────────────

/** The deck's render view, on `server` if given (a copy's), else the one logged in to. */
async function renderView(id: string, rev?: string, server?: string) {
  return api<{
    url: string;
    rev: string | null;
    scenes: DeckInfo['scenes'];
  }>(`/api/decks/${id}/view`, {
    body: { view: 'render', ...(rev ? { rev } : {}) },
    ...(server ? { server } : {}),
  });
}

async function deckId(args: Args): Promise<string> {
  if (typeof args.values.deck === 'string') return parseId(args.values.deck);
  return requireCopy().base.deck;
}

/** `tobos open`: the deck's page, what changed pushed first. Outside a deck, their decks. */
export async function open(out: Output, args: Args) {
  const position = args.positionals[0];
  if (!position && typeof args.values.deck !== 'string' && !findCopy()?.base) return openApp(out);
  const id = await deckId(args);
  const { pushed, problems } = await pushIfChanged(out, id);
  const info = await infoOf(id);
  // The page the server names, on Present's origin; the one the CLI talks to while it doesn't say.
  const url = info?.url || `${settings().server}/${id}`;
  const full = position ? `${url}#${position}` : url;
  const shareLink = info?.shareLink;
  const opened = !args.values.print && (await openUrl(full));
  // The URL alone on stdout, for whoever reads it from there; the link beside it.
  if (shareLink !== undefined) out.note(linkLine(shareLink).trim());
  out.result(
    { url: full, opened, pushed, problems, ...(shareLink !== undefined && { shareLink }) },
    () => full,
  );
}

const INFO_WAIT_MS = 2_000;

/** The deck's info, its page and share link; undefined where it doesn't come within INFO_WAIT_MS. */
async function infoOf(id: string): Promise<DeckInfo | undefined> {
  try {
    return await api<DeckInfo>(`/api/decks/${id}`, { timeoutMs: INFO_WAIT_MS });
  } catch {
    return undefined;
  }
}

async function openApp(out: Output) {
  const url = `${settings().server}/`;
  const opened = await openUrl(url);
  out.result({ url, opened }, () => url);
}

// ─── Exports and rendering ──────────────────────────────────────────────────

/** Render what's pushed. From the deck's own working copy, what changed is pushed first. */
export async function render(out: Output, args: Args) {
  const { renderBeats } = await import('./render.ts');
  const copy = findCopy();
  const deck = copy?.base ? { id: copy.base.deck, root: copy.root } : undefined;
  const id = typeof args.values.deck === 'string' ? parseId(args.values.deck) : deck?.id;
  if (!id) throw new CliError('Run this inside a deck you pulled, or pass --deck <id>.');
  // A version named, such as a follow's preview: drawn as it is, nothing pushed.
  const asked = typeof args.values.rev === 'string' ? args.values.rev.trim() : undefined;
  if (asked === '') throw new CliError('--rev takes a version: `tobos render --rev <rev>`.');
  const { pushed, uploaded, problems } = asked
    ? { pushed: false, uploaded: [] as string[], problems: [] }
    : await pushIfChanged(out, id, args.values.message as string);
  const view = await renderView(id, asked);
  const { url } = view;
  const rev = view.rev ?? undefined;

  const targets: string[] = [];
  const { scenes } = view;
  const wanted = args.values.all ? scenes.map((s) => s.id) : args.positionals;
  if (wanted.length === 0)
    throw new CliError('Render what? `tobos render scene/beat`, `tobos render scene`, or `--all`.');
  for (const ref of wanted) {
    const [sceneId, beat] = ref.split('/');
    const scene = scenes.find((s) => s.id === sceneId);
    if (!scene)
      throw new CliError(
        `No scene "${sceneId}" in the outline: \`tobos outline\` shows it, and places a scene.`,
      );
    if (beat) {
      const id = /^\d+$/.test(beat) ? scene.beats[Number(beat)] : beat;
      if (!id || !scene.beats.includes(id))
        throw new CliError(`No beat "${beat}" in scene "${sceneId}".`);
      targets.push(`${scene.id}/${id}`);
    } else targets.push(...scene.beats.map((b) => `${scene.id}/${b}`));
  }
  // Beside the deck's own working copy; any other deck's, here.
  const root = deck?.id === id ? deck.root : '.';
  const dir = resolve((args.values.out as string) ?? join(root, '.tobos', 'render'));
  const { files, errors } = await renderBeats(url, targets, {
    dir,
    film: Boolean(args.values.film),
    frames: Number(args.values.frames ?? 6),
    scale: Number(args.values.scale ?? 1),
    note: (m) => out.note(m),
  });
  out.result({ rev, pushed, uploaded, problems, files, errors }, () =>
    files
      .map(
        (f) =>
          `${f.position.padEnd(28)} ${relative(process.cwd(), f.path)}${f.late ? '  (not fully drawn)' : ''}`,
      )
      .join('\n'),
  );
}

// ─── Comments ───────────────────────────────────────────────────────────────

interface CommentAnswer {
  n: number;
  at: string;
  scene: string;
  beat: string;
  slide: { number: number; title: string; step: number; steps: number } | null;
  kind: 'area' | 'point';
  box: { x: number; y: number; w: number; h: number };
  text: string;
  inside: string[];
  edge: string[];
  target?: { x: number; y: number; w: number; h: number };
  rev: string | null;
  changedSince: boolean;
  by: string | null;
  made: string;
}

interface CommentsAnswer {
  deck: string;
  title: string;
  url: string;
  rev: string | null;
  comments: CommentAnswer[];
  missing?: number[];
}

const quoted = (list: string[]) => list.map((t) => `“${t}”`).join(', ');

function saidComment(c: CommentAnswer, picture?: { path: string; slide: string }): string {
  const where = c.slide
    ? `slide ${c.slide.number} “${c.slide.title}”${c.slide.steps > 1 ? `, step ${c.slide.step} of ${c.slide.steps}` : ''} (${c.at})`
    : `${c.at}, which the outline no longer has`;
  const what =
    c.kind === 'point'
      ? 'a pin'
      : c.box.w >= 1918 && c.box.h >= 1078
        ? 'the whole slide'
        : `an area of ${Math.round(c.box.w)}×${Math.round(c.box.h)} at ${Math.round(c.box.x)},${Math.round(c.box.y)}`;
  const lines = [
    `${c.n} · From: ${c.by ?? 'Unknown author'} · ${where}, ${what}${c.kind === 'point' ? ` at ${Math.round(c.box.x)},${Math.round(c.box.y)}` : ''}`,
    ...c.text.split('\n').map((line) => `    ${line}`),
  ];
  if (c.inside.length) lines.push(`  ${c.kind === 'point' ? 'On' : 'Inside'}: ${quoted(c.inside)}`);
  if (c.edge.length)
    lines.push(`  ${c.kind === 'point' ? 'Near it' : 'Cut by its edge'}: ${quoted(c.edge)}`);
  if (picture)
    lines.push(
      `  Picture: ${relative(process.cwd(), picture.path)} · the step whole: ${relative(process.cwd(), picture.slide)}`,
    );
  if (c.changedSince)
    lines.push(
      `  Marked on version ${c.rev?.slice(0, 7) ?? '?'}; the deck has changed since: render ${c.at} to see it now before you change it.`,
    );
  return lines.join('\n');
}

/**
 * `tobos comments`: what editors marked on the deck's slides, all or those numbered, with
 * pictures. `tobos comments delete <n…>`: those numbered deleted, as on the deck's page.
 */
export async function comments(out: Output, args: Args) {
  const id = await deckId(args);
  const server = findCopy()?.base?.server ?? settings().server;
  const deleting = args.positionals[0] === 'delete';
  const numbers = args.positionals.slice(deleting ? 1 : 0).map((p) => Number(p.replace(/^#/, '')));
  if (numbers.some((n) => !Number.isInteger(n) || n < 1))
    throw new CliError(
      deleting
        ? 'Delete comments by their numbers: `tobos comments delete 1 3`.'
        : 'Comments go by their numbers: `tobos comments 1 3`.',
    );
  if (deleting) {
    if (!numbers.length)
      throw new CliError(
        'Which ones? Delete comments by their numbers: `tobos comments delete 1 3`.',
      );
    const answer = await api<{ title: string; deleted: number[]; missing: number[] }>(
      `/api/decks/${id}/comments?n=${numbers.join(',')}`,
      { method: 'DELETE', server },
    );
    out.result(answer, () =>
      [
        answer.deleted.length
          ? `Deleted ${answer.deleted.length === 1 ? 'comment' : 'comments'} ${answer.deleted.join(', ')} from ${answer.title}.`
          : '',
        answer.missing.length
          ? `No comment ${answer.missing.join(', ')} on it: deleted, or never made.`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return;
  }
  const query = new URLSearchParams();
  if (numbers.length) query.set('n', numbers.join(','));
  const answer = await api<CommentsAnswer>(
    `/api/decks/${id}/comments${query.size ? `?${query}` : ''}`,
    { server },
  );
  const list = answer.comments;
  const pictures = new Map<number, { path: string; slide: string }>();
  const errors: string[] = [];
  if (list.length && !args.values['no-pictures']) {
    const { drawComments } = await import('./render.ts');
    const copy = findCopy();
    const root = copy?.base?.deck === id ? copy.root : '.';
    const dir = resolve((args.values.out as string) ?? join(root, '.tobos', 'comments'));
    // Each on the version it was marked on: the slide as the person saw it. Not one whose slide
    // the outline no longer has, which the view would draw on another.
    const byRev = new Map<string, CommentAnswer[]>();
    for (const c of list.filter((c) => c.slide)) {
      const rev = c.rev ?? answer.rev ?? '';
      byRev.set(rev, [...(byRev.get(rev) ?? []), c]);
    }
    for (const [rev, ones] of byRev) {
      if (!rev) continue;
      // Not drawn (no Chromium, say): said, and their words read all the same.
      try {
        const { url } = await renderView(id, rev, server);
        const drawn = await drawComments(url, ones, {
          dir,
          tag: byRev.size > 1 || rev !== answer.rev ? `@${rev.slice(0, 7)}` : '',
          note: (m) => out.note(m),
        });
        for (const p of drawn.pictures) pictures.set(p.n, p);
        errors.push(...drawn.errors);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        errors.push(`No picture of ${ones.map((c) => c.n).join(', ')}: ${why}`);
      }
    }
  }
  const shown = list.map((c) => ({
    ...c,
    ...(pictures.has(c.n) ? { picture: pictures.get(c.n) } : {}),
  }));
  out.result({ ...answer, comments: shown, ...(errors.length ? { errors } : {}) }, () => {
    const missing = answer.missing?.length
      ? `No comment ${answer.missing.join(', ')} on this deck: deleted, or never made.`
      : '';
    if (!list.length)
      return [
        missing,
        `No comments on ${answer.title}. Editors can add them on its page, ${answer.url}, with C.`,
      ]
        .filter(Boolean)
        .join('\n');
    const head = `${list.length === 1 ? 'A comment' : `${list.length} comments`} from deck editors on ${answer.title} (version ${answer.rev?.slice(0, 7) ?? 'none'} now):`;
    return [
      missing,
      head,
      ...list.map((c) => saidComment(c, pictures.get(c.n))),
      'Coordinates are the stage’s, 1920×1080. The orange marks show where they commented. Follow the user’s instructions when deciding how to address comments. If you carry one out, delete it afterwards: `tobos comments delete <n…>`.',
      errors.length ? `The deck threw while drawing: ${errors[0]}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  });
}

// ─── The skill ──────────────────────────────────────────────────────────────

export async function skill(out: Output, args: Args) {
  if (args.positionals[0] !== 'install')
    throw new CliError(
      '`tobos skill install` installs the skills; there is no other skill command.',
    );
  const targets = install();
  const refused = targets.filter((t) => t.action === 'refused');
  if (refused.length)
    throw new CliError(
      `Couldn't write the skills to ${refused.map((t) => t.dir).join(' or ')}: ${refused[0]!.reason}. ` +
        "A harness's sandbox can stop writes outside the working folder: ask the person to approve " +
        'the command, or to run `tobos skill install` themselves.',
      EXIT.error,
      { targets },
    );
  const kept = targets.filter((t) => t.action === 'kept');
  const next = [
    'New conversations in the harness load the skills.',
    ...kept.map(
      (t) =>
        `${t.dir} holds a skill of the person's own by that name, so the CLI left it as it is: it is theirs to rename or remove, if they want Tobos's ${t.skill} there.`,
    ),
  ].join(' ');
  out.result({ skills: SKILL_NAMES, version: VERSION, targets, next }, () =>
    [
      `The Tobos skills (${VERSION}):`,
      ...targets
        .filter((t) => t.action === 'installed')
        .map((t) => `  ${t.dir}  (${t.harnesses.join(', ')})`),
      next,
    ].join('\n'),
  );
}
