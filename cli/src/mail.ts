/**
 * `tobos mail`: the agent's door onto the person's inboxes. Each command is one of Mail's tools,
 * answered at Mail's own origin, which the server this machine is logged in to names, to an
 * account Mail is open to. Connecting an inbox and sending are the person's; `send` only asks.
 */
import { readFileSync } from 'node:fs';
import { api } from './api.ts';
import type { Args } from './commands.ts';
import { CliError, type Output } from './out.ts';

type Listed = {
  inbox: string;
  id: string;
  from: string;
  subject?: string;
  date: string;
  unread: boolean;
  snippet?: string;
  withheld?: string;
};

type Read = Listed & {
  to?: string;
  cc?: string;
  text?: string;
  /** Why the text is not all of it: Gmail didn't give a part of it. */
  incomplete?: string;
  attachments?: { name: string; type: string; size: number }[];
};

async function call<T = Record<string, unknown>>(tool: string, body: object): Promise<T> {
  const me = await api<{ email: string; mail?: string }>('/api/me');
  if (!me.mail)
    throw new CliError(
      `Tobos Mail is in closed beta, and ${me.email} isn’t in it. Someone invited opens their invite link and logs in there as ${me.email}; then this works.`,
    );
  return api<T>(`/api/${tool}`, { server: me.mail, mail: true, body });
}

/** An option given once, several times, or not at all, as a list. */
const list = (value: string | boolean | string[] | undefined): string[] =>
  value === undefined || typeof value === 'boolean' ? [] : ([] as string[]).concat(value);

const inboxOf = (args: Args) =>
  typeof args.values.inbox === 'string' ? { inbox: args.values.inbox } : {};

const line = (m: Listed) =>
  [
    m.unread ? '•' : ' ',
    m.id.padEnd(17),
    m.date.slice(0, 22).padEnd(22),
    m.from.slice(0, 30).padEnd(30),
    m.withheld ? '(withheld: a code or a sign-in link)' : (m.subject ?? ''),
  ].join(' ');

const shown = (m: Read) =>
  [
    `From: ${m.from}`,
    m.to && `To: ${m.to}`,
    m.cc && `Cc: ${m.cc}`,
    m.subject !== undefined && `Subject: ${m.subject}`,
    `Date: ${m.date}`,
    `Id: ${m.id} in ${m.inbox}`,
    ...(m.attachments ?? []).map((a) => `Attachment: ${a.name} (${a.type}, ${a.size} bytes)`),
    m.incomplete && `Incomplete: ${m.incomplete}`,
    '',
    m.withheld ?? m.text ?? '',
  ]
    .filter((l) => l !== undefined && l !== false)
    .join('\n');

/** The body of a draft: --text, or what comes on stdin. */
function draftText(args: Args): string {
  if (typeof args.values.text === 'string') return args.values.text;
  if (process.stdin.isTTY) throw new CliError('Give the draft’s text with --text, or on stdin.');
  return readFileSync(0, 'utf8');
}

/** An IMAP inbox's messages moved to another folder have new ids there: each, old to new. */
const movedTo = (ids: Record<string, string> | undefined) =>
  ids && Object.keys(ids).length
    ? `\nTheir ids now: ${Object.entries(ids)
        .map(([was, now]) => `${was} → ${now}`)
        .join(', ')}`
    : '';

const COMMANDS: Record<string, (out: Output, args: Args, rest: string[]) => Promise<void>> = {
  async inboxes(out) {
    const answer = await call<{
      inboxes: { address: string; paused?: boolean; reconnect?: boolean }[];
      connect: string;
    }>('inboxes', {});
    const said = (i: (typeof answer.inboxes)[number]) =>
      `${i.paused ? '  (paused)' : ''}${
        i.reconnect
          ? `  (Google ended Tobos’s access: the person connects it again at ${answer.connect})`
          : ''
      }`;
    out.result(answer, () =>
      answer.inboxes.length
        ? answer.inboxes.map((i) => `${i.address}${said(i)}`).join('\n')
        : `No inbox is connected: the person connects one at ${answer.connect}`,
    );
  },

  async search(out, args, rest) {
    const query = rest.join(' ');
    const answer = await call<{
      messages: Listed[];
      next?: string | Record<string, string>;
      failed?: { inbox: string; message: string }[];
    }>('search', {
      ...(query ? { query } : {}),
      ...inboxOf(args),
      ...(list(args.values.label).length ? { labels: list(args.values.label) } : {}),
      ...(typeof args.values.max === 'string' ? { max: Number(args.values.max) } : {}),
      ...(typeof args.values.page === 'string' ? { page: args.values.page } : {}),
    });
    // Which inboxes went unsearched is said, so "Nothing found" is never said of one that wasn't.
    const next =
      typeof answer.next === 'string'
        ? [`More: --page ${answer.next}`]
        : Object.entries(answer.next ?? {}).map(
            ([inbox, page]) => `More in ${inbox}: --inbox ${inbox} --page ${page}`,
          );
    const failed = (answer.failed ?? []).map((f) => `Not searched, ${f.inbox}: ${f.message}`);
    out.result(answer, () =>
      [
        answer.messages.length ? answer.messages.map(line).join('\n') : 'Nothing found.',
        ...next,
        ...failed,
      ].join('\n'),
    );
  },

  async read(out, args, rest) {
    const thread = args.values.thread;
    const draft = args.values.draft;
    const asked =
      typeof thread === 'string'
        ? { thread }
        : typeof draft === 'string'
          ? { draft }
          : rest[0]
            ? { message: rest[0] }
            : undefined;
    if (!asked) throw new CliError('Name a message, or --thread <id>, or --draft <id>.');
    const answer = await call<Read & { messages?: Read[] }>('read', { ...asked, ...inboxOf(args) });
    out.result(answer, () =>
      answer.messages ? answer.messages.map(shown).join('\n\n') : shown(answer),
    );
  },

  async labels(out, args) {
    const answer = await call<{ labels: { id: string; name: string }[] }>('labels', inboxOf(args));
    out.result(answer, () =>
      answer.labels.map((l) => (l.id === l.name ? l.id : `${l.name}  (${l.id})`)).join('\n'),
    );
  },

  async sort(out, args, rest) {
    if (rest.length === 0) throw new CliError('Name the messages to sort, by their ids.');
    const { values } = args;
    const add = [
      ...list(values.add),
      ...(values.unread ? ['UNREAD'] : []),
      ...(values.star ? ['STARRED'] : []),
    ];
    const remove = [
      ...list(values.remove),
      ...(values.archive ? ['INBOX'] : []),
      ...(values.read ? ['UNREAD'] : []),
    ];
    if (values.trash || values.untrash)
      throw new CliError(
        `The trash is a command of its own: tobos mail trash ${rest.join(' ')}${values.untrash ? ' --restore' : ''}`,
      );
    const answer = await call<{ ids?: Record<string, string> }>('sort', {
      messages: rest,
      ...(add.length ? { add } : {}),
      ...(remove.length ? { remove } : {}),
      ...inboxOf(args),
    });
    out.result(
      answer,
      () => `Sorted ${rest.length} message${rest.length === 1 ? '' : 's'}.${movedTo(answer.ids)}`,
    );
  },

  async trash(out, args, rest) {
    if (rest.length === 0) throw new CliError('Name the messages to move, by their ids.');
    const restore = args.values.restore === true;
    const answer = await call<{ ids?: Record<string, string> }>('trash', {
      messages: rest,
      ...(restore ? { restore } : {}),
      ...inboxOf(args),
    });
    const n = `${rest.length} message${rest.length === 1 ? '' : 's'}`;
    out.result(
      answer,
      () =>
        `${restore ? `Brought ${n} out of the trash.` : `Moved ${n} to the trash.`}${movedTo(answer.ids)}`,
    );
  },

  async drafts(out, args) {
    const answer = await call<{ drafts: { draft: string; to?: string; subject?: string }[] }>(
      'drafts',
      inboxOf(args),
    );
    out.result(answer, () =>
      answer.drafts.length
        ? answer.drafts
            .map(
              (d) =>
                `${d.draft.padEnd(20)} ${(d.to ?? '').slice(0, 30).padEnd(30)} ${d.subject ?? ''}`,
            )
            .join('\n')
        : 'No drafts.',
    );
  },

  async draft(out, args) {
    const { values } = args;
    const answer = await call<{ draft: string; inbox: string }>('draft', {
      text: draftText(args),
      ...(list(values.to).length ? { to: list(values.to) } : {}),
      ...(list(values.cc).length ? { cc: list(values.cc) } : {}),
      ...(list(values.bcc).length ? { bcc: list(values.bcc) } : {}),
      ...(typeof values.subject === 'string' ? { subject: values.subject } : {}),
      ...(typeof values.reply === 'string' ? { reply: values.reply } : {}),
      ...(typeof values.draft === 'string' ? { draft: values.draft } : {}),
      ...inboxOf(args),
    });
    out.result(
      answer,
      () =>
        `Drafted ${answer.draft} in ${answer.inbox}: not sent. \`tobos mail send ${answer.draft}\` asks the person to send it.`,
    );
  },

  async discard(out, args, rest) {
    if (!rest[0]) throw new CliError('Name the draft to delete.');
    const answer = await call('discard', { draft: rest[0], ...inboxOf(args) });
    out.result(answer, () => `Deleted the draft ${rest[0]}.`);
  },

  async send(out, args, rest) {
    if (!rest[0]) throw new CliError('Name the draft to send.');
    const answer = await call<{ approve: string; sendsIn?: string }>('send', {
      draft: rest[0],
      ...inboxOf(args),
    });
    out.result(answer, () =>
      answer.sendsIn
        ? `Asked to send ${rest[0]}: the person reads it at ${answer.approve} and sends it from ${answer.sendsIn}, as Microsoft doesn’t deliver what apps send for a personal address. Tell them.`
        : `Asked to send ${rest[0]}: it waits for the person’s Send at ${answer.approve}. Tell them.`,
    );
  },
};

export async function mail(out: Output, args: Args) {
  const [command, ...rest] = args.positionals;
  const run = command ? COMMANDS[command] : undefined;
  if (!run)
    throw new CliError(
      `\`tobos mail\` takes one of ${Object.keys(COMMANDS).join(', ')}. \`tobos help\` says what each does.`,
    );
  await run(out, args, rest);
}
