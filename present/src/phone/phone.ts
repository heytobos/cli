/**
 * The phone page, at `<content origin>/<code>`: whatever activity the presenter is on, to answer
 * once. Our code only, never a deck's. No account and no cookies: what the phone keeps in
 * localStorage is for one session only (Kept), and a phone that only looks keeps and sends nothing.
 */
import type { PhoneActivity, PhoneState } from '../activities.ts';
import { stream } from '../viewer/stream.ts';

const code = location.pathname.split('/')[1] ?? '';
const root = document.getElementById('tobos-phone')!;

/** How often a phone looks whether the deck went live, while it isn't. */
const POLL_MS = 30_000;
/**
 * How often it looks instead, and for how long, once the server is back from a restart before the
 * presenter's window is: the presenter's next report opens the poll again within seconds.
 */
const SOON_MS = 2_000;
const SOON_FOR_MS = 60_000;
/** How long what the phone keeps lasts after the page was last open. */
const KEEP_MS = 3 * 60 * 60_000;

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private browsing may refuse: the phone just forgets.
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      // as above
    }
  },
};

/** A random v4 UUID; crypto.randomUUID() needs a secure context, which a dev server isn't. */
function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * What the phone keeps for the deck, under `tobos:phone:<code>`, for one session: its id in it,
 * made when it sends its first answer, so that its answers stay together and each counts once;
 * what it has answered, so that a reload doesn't offer it again; and what it has typed but not
 * sent. All of it goes when the phone sees another session live, or 3 hours after the page was last
 * open (`until`, renewed while it is). The next session, or another deck, gets another id, so one
 * phone's answers can't be lined up across them.
 */
interface Kept {
  show: string;
  participant?: string;
  until: number;
  sent: string[];
  drafts: Record<string, Record<string, string>>;
}
const KEPT = 'tobos:phone:';
const keptKey = `${KEPT}${code}`;

function parse(text: string | null): Kept | null {
  try {
    const kept = JSON.parse(text ?? 'null') as Partial<Kept> | null;
    return typeof kept?.show === 'string' &&
      typeof kept.until === 'number' &&
      Array.isArray(kept.sent) &&
      typeof kept.drafts === 'object' &&
      kept.drafts !== null
      ? (kept as Kept)
      : null;
  } catch {
    return null;
  }
}

// On every load, since localStorage expires nothing by itself: whatever has expired, for any deck,
// goes.
try {
  for (const key of Object.keys(localStorage)) {
    const expired = key.startsWith(KEPT) && !((parse(store.get(key))?.until ?? 0) > Date.now());
    if (expired) localStorage.removeItem(key);
  }
} catch {
  // Storage refused: nothing was kept.
}

let kept = parse(store.get(keptKey));

let state: PhoneState | null = null;
/** An activity closed while it was open here, unsent. */
let closed = false;
let sending = false;
let error = '';
/** A response's id, kept across retries of the same answer, so a retry is never counted twice. */
const pending = new Map<string, string>();
/** The option picked in the open poll. */
let picked: string | null = null;
/**
 * An answer the server didn't take because it was away or the deck wasn't live, as while a release
 * restarts it: sent again once the same poll is open again in the same session.
 */
type Unsent = { show: string; activity: string; value: unknown };
let unsent: Unsent | null = null;
/** Until when the phone looks every few seconds rather than every 30 (SOON_MS). */
let soonUntil = 0;
const lookSoon = () => (soonUntil = Date.now() + SOON_FOR_MS);

/**
 * The objection's mail, in the notice the server puts on the page: the join code goes in, and the
 * phone's id in this session, which only the phone knows, so that its answers can be found.
 */
const objection = document.querySelector<HTMLAnchorElement>('a[data-object]');
const mailto = objection?.getAttribute('href') ?? '';

/** More, in the notice: opens the rest in place, and brings it into view on a short screen. */
const more = document.querySelector<HTMLButtonElement>('button.notice-more');
const details = document.getElementById('notice-details');
more?.addEventListener('click', () => {
  const open = more.getAttribute('aria-expanded') !== 'true';
  more.setAttribute('aria-expanded', String(open));
  if (!details) return;
  details.hidden = !open;
  if (open) details.scrollIntoView({ block: 'nearest' });
});

/** What follows from what the phone keeps, outside the screen the script draws. */
function changed() {
  // Sent an answer in this session, here or before a reload: the notice's first line has been read,
  // and goes (phone.css). Another session, the next one or a new one the presenter started, has
  // forgotten what was sent, and has it again.
  document.body.classList.toggle('answered', !!kept?.sent.length);
  if (!objection) return;
  const [ask, codeIs, idIs] =
    objection.closest('[lang]')?.getAttribute('lang') === 'de'
      ? ['Bitte löschen Sie meine Antworten.', 'Code', 'Zufallszahl dieses Handys']
      : ['Please delete my answers.', 'Join code', "This phone's random number"];
  const id = kept?.participant;
  const lines = [ask, '', `${codeIs}: ${code}`, ...(id ? [`${idIs}: ${id}`] : [])];
  objection.href = `${mailto}&body=${encodeURIComponent(lines.join('\r\n'))}`;
}

/** Keep this, for 3 hours from now. */
function keep(next: Omit<Kept, 'until'>) {
  kept = { ...next, until: Date.now() + KEEP_MS };
  store.set(keptKey, JSON.stringify(kept));
  changed();
}

/** Forget all the phone kept for the deck, its id with it. */
function forget() {
  kept = null;
  store.remove(keptKey);
  pending.clear();
  changed();
}

/**
 * What the phone keeps, while it may still use it: before its time is up, and for the session that
 * is live, if one is. Otherwise it is forgotten.
 */
function mine(): Kept | null {
  if (kept && (kept.until <= Date.now() || (state?.live && kept.show !== state.show))) forget();
  return kept;
}

const blank = (show: string): Omit<Kept, 'until'> => ({ show, sent: [], drafts: {} });

/** The page is open: what the phone keeps lasts 3 hours from now, unless its time is up. */
function renew() {
  const here = mine();
  if (here) keep(here);
}
// Renewed as the page opens, wakes and stays open. A page asleep in the background renews
// nothing, and finds it gone if it wakes more than 3 hours later.
window.setInterval(renew, 60_000);

// The page open twice, as after a second scan: what one keeps, the other uses, so that the phone
// has one id in the session.
window.addEventListener('storage', (event) => {
  if (event.key !== keptKey && event.key !== null) return;
  kept = parse(store.get(keptKey));
  changed();
  render();
});

const open = (): PhoneActivity | null => (state?.live ? state.activity : null);
const sent = (activity: PhoneActivity) =>
  state?.live === true && mine()?.sent.includes(activity.id) === true;

function apply(next: PhoneState) {
  const before = open();
  const after = next.live ? next.activity : null;
  if (before && before.id !== after?.id) {
    if (!sent(before) && !after) closed = true;
    picked = null;
    error = '';
  }
  if (after) closed = false;
  state = next;
  // Another session live: what the phone kept for the last one goes.
  mine();
  changed();
  if (next.live) follow();
  else stopFollowing();
  render();
  // The answer the server didn't take, once its poll is back: sent again, or, with another poll
  // or session live, forgotten.
  if (!unsent || !next.live || sending) return;
  const held = unsent;
  unsent = null;
  if (after && next.show === held.show && after.id === held.activity && !sent(after))
    void send(after, held.value);
}

/** What is open now, from the server: whether it could be asked. */
async function look(): Promise<boolean> {
  try {
    const response = await fetch(`/${code}/state`, { cache: 'no-store' });
    if (!response.ok) return false;
    apply((await response.json()) as PhoneState);
    return true;
  } catch {
    return false;
  }
}

// While nothing is live: a look every 30 s, and whenever the page is shown again. Offline for a
// moment, the next look tries again. Shown again while live, the stream starts afresh, which the
// server answers with the state: a phone asleep, as iOS puts one, kept no connection, though its
// stream may look open or still wait a minute to reconnect.
let timer = 0;
const nextLook = () => (Date.now() < soonUntil ? SOON_MS : POLL_MS);
async function poll() {
  window.clearTimeout(timer);
  await look();
  if (!events) timer = window.setTimeout(poll, nextLook());
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  renew();
  render();
  if (!events) return void poll();
  events();
  events = null;
  follow();
});

// While live: the server's stream of the same state, which reconnects by itself (stream.ts). The
// server sends the state as each connection opens, so a reconnect needs no look of its own. A
// reconnect that finds the deck not live found the server restarted, which forgot where the
// presenter is until the presenter's window reports again: the phone looks every few seconds.
let events: (() => void) | null = null;
function follow() {
  if (events) return;
  window.clearTimeout(timer);
  let reopened = false;
  events = stream(
    `/${code}/events`,
    {
      state: (data) => {
        const next = JSON.parse(data) as PhoneState;
        if (reopened && !next.live) lookSoon();
        reopened = false;
        apply(next);
      },
    },
    (again) => (reopened = again),
  );
}
function stopFollowing() {
  if (!events) return;
  events();
  events = null;
  timer = window.setTimeout(poll, nextLook());
}

const draft = (activity: PhoneActivity) => mine()?.drafts[activity.id] ?? {};

async function send(activity: PhoneActivity, value: unknown) {
  if (sending || !state?.live) return;
  const show = state.show;
  // The phone's id in this session: made with its first answer, and kept for the rest of the
  // session.
  const here = mine() ?? blank(show);
  const participant = here.participant ?? uuid();
  if (!here.participant) keep({ ...here, participant });
  sending = true;
  error = '';
  update();
  const id = pending.get(activity.id) ?? uuid();
  pending.set(activity.id, id);
  try {
    const response = await fetch(`/${code}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The session goes with the answer: the server takes it in that session only, as the id is.
      body: JSON.stringify({ id, participant, show, activity: activity.id, value }),
    });
    if (response.status === 202) {
      // Unless another session went live meanwhile, which the answer is no part of.
      const now = mine();
      if (now?.show === show) {
        const drafts = { ...now.drafts };
        delete drafts[activity.id];
        keep({ ...now, sent: [...now.sent, activity.id], drafts });
      }
      pending.delete(activity.id);
    } else if (response.status === 409) {
      // Closed, or the session is over: the presenter started a new one while it was on its way.
      // What is open now says which. Open again in the next session, it may be sent again, with an
      // id of that one. Nothing live, as just after a restart: it goes again if the poll comes back.
      // Soon, before the look, which sets the next one going.
      lookSoon();
      const asked = await look();
      if (!asked || !state?.live) unsent = { show, activity: activity.id, value };
      if (!asked) {
        closed = true;
        if (state?.live) state = { ...state, activity: null };
      } else if (open()?.id === activity.id)
        error =
          state?.live && state.show !== show
            ? 'A new session started. Send again.'
            : "That couldn't be sent.";
    } else if (response.status === 429) error = 'Too many tries. Wait a minute, then send again.';
    else {
      // The server away, as while a release restarts it (the proxy's 502).
      if (response.status >= 500) away({ show, activity: activity.id, value });
      error = "That couldn't be sent.";
    }
  } catch {
    away({ show, activity: activity.id, value });
    error = "Couldn't reach the server. Send again.";
  }
  sending = false;
  render();
}

/** The server didn't take the answer for being away or not live: it goes when the poll is back. */
function away(answer: Unsent) {
  unsent = answer;
  lookSoon();
}

// Rendering. The page is rebuilt only when what it shows changes, so typing keeps its focus.

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('aria-') || key.startsWith('data-')) node.setAttribute(key, String(value));
    else (node as unknown as Record<string, unknown>)[key] = value;
  }
  node.append(...children);
  return node;
}

let shown = '';
let sendButton: HTMLButtonElement | null = null;
let errorLine: HTMLElement | null = null;
let ready: () => boolean = () => false;

/** A screen of one line; that the answer went, with Lucide's check, as Hanken has no ✓. */
function message(text: string, sent = false) {
  root.replaceChildren(
    sent
      ? el('p', { className: 'message sent' }, icon('M20 6 9 17l-5-5', 24), text)
      : el('p', { className: 'message' }, text),
  );
  sendButton = errorLine = null;
}

/** A Lucide icon at stroke 1.5, from its path; its words beside it say what it means. */
function icon(d: string, size: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(name, value);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

function render() {
  const activity = open();
  const screen = !state
    ? 'loading'
    : activity
      ? sent(activity)
        ? `sent:${activity.id}`
        : `open:${activity.id}`
      : closed
        ? 'closed'
        : state.live
          ? 'waiting'
          : 'idle';
  if (screen !== shown) {
    shown = screen;
    if (screen === 'loading') message('Loading…');
    else if (screen === 'idle') message('Nothing is live here right now.');
    else if (screen === 'waiting') message('Waiting for the next poll…');
    else if (screen === 'closed') message('This poll has closed.');
    else if (screen.startsWith('sent:')) message('Sent', true);
    else if (activity?.kind === 'choice') showChoice(activity);
    else if (activity?.kind === 'text') showText(activity);
  }
  update();
}

/** What changes without rebuilding: the button and the error line. */
function update() {
  if (sendButton) {
    sendButton.disabled = sending || !ready();
    sendButton.setAttribute('aria-busy', String(sending));
    if (sending !== sendButton.classList.contains('sending')) {
      sendButton.classList.toggle('sending', sending);
      sendButton.replaceChildren(sending ? spinner('Sending…') : 'Send');
    }
  }
  if (errorLine) errorLine.textContent = error;
}

/** system.css's spinner: Lucide's loader-circle, turning beside its words. */
const spinner = (label: string) =>
  el('span', { className: 'spinner' }, icon('M21 12a9 9 0 1 1-6.219-8.56', 16), label);

function actions(onSend: () => void): HTMLElement {
  sendButton = el(
    'button',
    { type: 'button', className: 'btn btn-primary send', onclick: onSend },
    'Send',
  );
  errorLine = el('p', { className: 'error alert', role: 'alert' });
  return el('div', { className: 'actions' }, sendButton, errorLine);
}

function showChoice(activity: Extract<PhoneActivity, { kind: 'choice' }>) {
  // Nothing picked yet on this screen: not what was picked before it was sent, or another session.
  picked = null;
  const buttons = activity.options.map((option) =>
    el(
      'button',
      {
        type: 'button',
        className: 'option',
        role: 'radio',
        'aria-checked': 'false',
        onclick: () => {
          picked = option;
          for (const b of buttons) b.setAttribute('aria-checked', String(b.textContent === option));
          update();
        },
      },
      option,
    ),
  );
  ready = () => picked !== null && activity.options.includes(picked);
  root.replaceChildren(
    el('h1', {}, activity.prompt),
    el(
      'div',
      { className: 'options', role: 'radiogroup', 'aria-label': activity.prompt },
      ...buttons,
    ),
    actions(() => {
      if (picked !== null) void send(activity, { option: picked });
    }),
  );
}

function showText(activity: Extract<PhoneActivity, { kind: 'text' }>) {
  const saved = draft(activity);
  const inputs = activity.fields.map((field) => {
    const input = field.multiline
      ? el('textarea', { rows: 4, className: 'input' })
      : el('input', { type: 'text', autocomplete: 'off', className: 'input' });
    input.maxLength = field.max;
    input.name = field.id;
    input.value = (saved[field.id] ?? '').slice(0, field.max);
    input.addEventListener('input', () => {
      const values = Object.fromEntries(inputs.map((i) => [i.name, i.value]));
      if (state?.live) {
        const here = mine() ?? blank(state.show);
        keep({ ...here, drafts: { ...here.drafts, [activity.id]: values } });
      }
      update();
    });
    return input;
  });
  ready = () => inputs.some((i) => i.value.trim() !== '');
  root.replaceChildren(
    ...(activity.prompt ? [el('h1', {}, activity.prompt)] : []),
    ...activity.fields.map((field, i) => el('label', {}, el('span', {}, field.label), inputs[i]!)),
    actions(() => {
      const fields = Object.fromEntries(inputs.map((i) => [i.name, i.value]));
      void send(activity, { fields });
    }),
  );
}

renew();
changed();
render();
void poll();
