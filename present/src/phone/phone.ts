/**
 * The phone page, at `<content origin>/<code>`: whatever activity the presenter is on, to answer
 * once. No account and no cookies: what the phone keeps in localStorage is for one session only
 * (Kept), and a phone that only looks keeps and sends nothing.
 */
import type { PhoneActivity, PhoneState } from '../activities.ts';
import { stream } from '../viewer/stream.ts';

const code = location.pathname.split('/')[1] ?? '';
const root = document.getElementById('tobos-phone')!;

/** How often a phone looks whether the deck went live, while it isn't. */
const POLL_MS = 30_000;
/** How often it looks instead, and for how long, once the server is back from a restart. */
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
      // Private browsing may refuse.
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
 * What the phone keeps for the deck, under `tobos:phone:<code>`, for one session: its id, made
 * with its first answer, what it has answered, and what it has typed but not sent. It goes aside
 * when the phone joins another session, and all of it 3 hours after the page was last open. The
 * next session, or another deck, gets another id, so one phone's answers can't be lined up across
 * them.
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
/**
 * What it kept for the session before, set aside when it joined another: the presenter may
 * continue that one, where the phone's id and what it sent still count.
 */
const asideKey = `${keptKey}:aside`;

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

// localStorage expires nothing by itself: on every load, whatever has expired, for any deck, goes.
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
let picked: string | null = null;
/**
 * An answer the server didn't take because it was away or the deck wasn't live, as while a release
 * restarts it: sent again once the same poll is open again in the same session, else forgotten.
 */
type Unsent = { show: string; activity: string; value: unknown };
let unsent: Unsent | null = null;
let soonUntil = 0;
const lookSoon = () => (soonUntil = Date.now() + SOON_FOR_MS);

/**
 * A phone left open from an earlier session is asked to join the next one before it follows or
 * counts in it: someone who left the room counts in no later one. So the tab keeps the session it
 * last followed, for itself alone (sessionStorage): the whole room's session id, which identifies
 * no one. A tab that slept through the session's end, or that the browser reloaded, still knows it
 * came from an earlier session when it wakes into a later one.
 */
const SEEN = `tobos:seen:${code}`;
let seen: string | null = (() => {
  try {
    return sessionStorage.getItem(SEEN);
  } catch {
    return null;
  }
})();
function see(show: string) {
  seen = show;
  try {
    sessionStorage.setItem(SEEN, show);
  } catch {
    // Refused: the tab just forgets.
  }
}
/** Another session is live than the one this tab followed: its person hasn't joined it yet. */
const stale = () => !!state?.live && seen !== null && state.show !== seen;

/** Join: the tab follows the live session, and counts in it, from a clean screen. */
function joinSession() {
  if (!state?.live) return;
  see(state.show);
  error = '';
  shown = '';
  closed = false;
  follow();
  render();
}

/** The objection's mail carries the join code and the phone's id, so that its answers can be found. */
const objection = document.querySelector<HTMLAnchorElement>('a[data-object]');
const mailto = objection?.getAttribute('href') ?? '';

const more = document.querySelector<HTMLButtonElement>('button.notice-more');
const details = document.getElementById('notice-details');
more?.addEventListener('click', () => {
  const open = more.getAttribute('aria-expanded') !== 'true';
  more.setAttribute('aria-expanded', String(open));
  if (!details) return;
  details.hidden = !open;
  if (open) details.scrollIntoView({ block: 'nearest' });
});

function changed() {
  // Sent an answer in this session: the notice's first line has been read, and goes (phone.css).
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

function keep(next: Omit<Kept, 'until'>) {
  kept = { ...next, until: Date.now() + KEEP_MS };
  store.set(keptKey, JSON.stringify(kept));
  changed();
}

function forget() {
  kept = null;
  store.remove(keptKey);
  pending.clear();
  changed();
}

/**
 * What the phone keeps, for the session that is live, while its time isn't up. Kept for another,
 * it waits while the phone hasn't joined the live one, and goes aside once it has: the presenter
 * may yet continue that session, which has what the phone kept for it back.
 */
function mine(): Kept | null {
  if (kept && kept.until <= Date.now()) forget();
  if (!state?.live || stale() || kept?.show === state.show) return kept;
  const aside = parse(store.get(asideKey));
  const back = aside?.show === state.show && aside.until > Date.now() ? aside : null;
  if (!kept && !back) return null;
  if (kept) store.set(asideKey, JSON.stringify(kept));
  kept = back;
  if (back) store.set(keptKey, JSON.stringify(back));
  else store.remove(keptKey);
  pending.clear();
  changed();
  return kept;
}

const blank = (show: string): Omit<Kept, 'until'> => ({ show, sent: [], drafts: {} });

function renew() {
  const here = mine();
  if (here) keep(here);
}
// A page asleep in the background renews nothing, and finds it gone if it wakes 3 hours later.
window.setInterval(renew, 60_000);

// The page open twice, as after a second scan: the phone has one id in the session.
window.addEventListener('storage', (event) => {
  if (event.key !== keptKey && event.key !== null) return;
  kept = parse(store.get(keptKey));
  changed();
  render();
});

const open = (): PhoneActivity | null => (state?.live ? state.activity : null);
const sent = (activity: PhoneActivity) =>
  state?.live === true && mine()?.sent.includes(activity.id) === true;

/** `ended`: presenting stopped, rather than the server restarting: the session's end says so. */
function apply(next: PhoneState, ended = false) {
  // Presenting stopped: Present again soon after goes on in the same session (activities.ts,
  // RESUME_MS), which the phone has back within seconds rather than at its next look.
  if (state?.live && !next.live) lookSoon();
  const before = open();
  const after = next.live ? next.activity : null;
  // A poll on a session the phone hasn't joined was never its own to close.
  const joined = !stale();
  if (before && before.id !== after?.id) {
    if (!sent(before) && !after && !ended && joined) closed = true;
    picked = null;
    error = '';
  }
  if (after || ended) closed = false;
  state = next;
  mine();
  changed();
  if (next.live && !stale()) {
    see(next.show);
    follow();
  } else stopFollowing();
  render();
  if (!unsent || !next.live || sending) return;
  const held = unsent;
  unsent = null;
  if (after && next.show === held.show && after.id === held.activity && !sent(after))
    void send(after, held.value);
}

/** Asks the server what is open now: whether it could be asked. */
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

// Shown again while live, the stream starts afresh: a phone iOS put to sleep kept no connection,
// though its stream may look open or still wait a minute to reconnect.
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
  if (!events || stale()) return void poll();
  events();
  events = null;
  follow();
});

// A reconnect that finds the deck not live found the server restarted, which forgot where the
// presenter is until the presenter's window reports again: the phone looks every few seconds.
let events: (() => void) | null = null;
function follow() {
  if (events) return;
  window.clearTimeout(timer);
  let reopened = false;
  events = stream(
    `/${code}/events${seen ? `?was=${encodeURIComponent(seen)}` : ''}`,
    {
      state: (data) => {
        const next = JSON.parse(data) as PhoneState;
        if (reopened && !next.live) lookSoon();
        const ended = !reopened && !next.live;
        reopened = false;
        apply(next, ended);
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
      // Closed, or the session is over: what is open now says which. Soon, before the look, which
      // sets the next one going.
      lookSoon();
      const asked = await look();
      if (!asked || !state?.live) unsent = { show, activity: activity.id, value };
      if (!asked) {
        closed = true;
        if (state?.live) state = { ...state, activity: null };
      } else if (open()?.id === activity.id && !stale())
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
    : stale()
      ? `join:${activity ? 'poll' : 'none'}`
      : activity
        ? sent(activity)
          ? `sent:${activity.id}`
          : `open:${activity.id}`
        : closed
          ? 'closed'
          : state.live
            ? 'waiting'
            : // Nothing live, on a tab that followed a session: it has ended, as far as it knows.
              seen
              ? 'ended'
              : 'idle';
  if (screen !== shown) {
    shown = screen;
    if (screen === 'loading') message('Loading…');
    else if (screen === 'ended') screenOf('This session has ended.', 'Thanks for taking part.');
    else if (screen.startsWith('join:')) showJoin(!!activity);
    else if (screen === 'idle') message('Nothing is live here right now.');
    else if (screen === 'waiting') message('Waiting for the next poll…');
    else if (screen === 'closed') message('This poll has closed.');
    else if (screen.startsWith('sent:')) message('Sent', true);
    else if (activity?.kind === 'choice') showChoice(activity);
    else if (activity?.kind === 'text') showText(activity);
  }
  update();
}

/** A screen of a heading, a line and its buttons: the session ended, or another to join. */
function screenOf(head: string, line: string, ...buttons: HTMLElement[]) {
  root.replaceChildren(
    el(
      'div',
      { className: 'rejoin' },
      el('h1', { className: 'rejoin-head' }, head),
      el('p', { className: 'rejoin-text', role: 'status' }, line),
      ...buttons,
    ),
  );
  sendButton = errorLine = null;
}

const button = (label: string, onclick: () => void) =>
  el('button', { type: 'button', className: 'btn btn-primary rejoin-btn', onclick }, label);

function showJoin(pollOpen: boolean) {
  screenOf(
    'A new session started.',
    pollOpen ? 'A poll is open. Join to answer it.' : 'Join to take part in this one.',
    button('Join this session', joinSession),
  );
}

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
