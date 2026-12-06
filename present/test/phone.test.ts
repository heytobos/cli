// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhoneActivity, PhoneState } from '../src/activities.ts';

/**
 * The phone page's script against a server of the test's own: what the phone keeps, what it
 * sends with what, and when it forgets.
 */
const CODE = '123456';
const KEY = `tobos:phone:${CODE}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const poll = (id: string): PhoneActivity => ({
  id,
  kind: 'choice',
  prompt: 'Tea or coffee?',
  options: ['Tea', 'Coffee'],
});
const live = (show: string, activity: PhoneActivity | null = poll('drink')): PhoneState => ({
  live: true,
  show,
  activity,
});

/**
 * The server: what it is asked, the state it tells, and the answers sent to it, which it takes
 * (202) in the show that is live, and refuses (409) in any other. While it is `down`, as a release
 * restarts it, the proxy answers 502.
 */
let asked: string[] = [];
let state: PhoneState = { live: false };
let answers: { id: string; participant: string; show: string; activity: string }[] = [];
let streams: FakeEventSource[] = [];
let down = false;

/** The server's stream of states, which the test tells. */
class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  private listeners = new Map<string, (event: MessageEvent<string>) => void>();
  constructor(url: string) {
    asked.push(`GET ${url}`);
    streams.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  tell(next: PhoneState) {
    state = next;
    this.listeners.get('state')?.({ data: JSON.stringify(next) } as MessageEvent<string>);
  }
  /** The server went away: the reconnect was refused, which ends an EventSource for good. */
  drop() {
    this.readyState = FakeEventSource.CLOSED;
    this.listeners.get('error')?.({} as MessageEvent<string>);
  }
  /** Connected, and told the state, as the server does on each connection. */
  connect(next: PhoneState) {
    this.listeners.get('open')?.({} as MessageEvent<string>);
    this.tell(next);
  }
}

/** Whatever the page set going, run to its end. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The page opened, as the server sends it: the script draws into `main`, below which the notice
 * holds the objection's mail. A page opened before is closed: its timers end, and the clock,
 * which clearing them would set back, goes on.
 */
async function open(lang = 'en') {
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  document.body.className = '';
  document.body.innerHTML = `<main id="tobos-phone"></main>
<footer lang="${lang}"><a href="mailto:hey@tobos.ai?subject=Delete%20my%20answers" data-object
>write to hey@tobos.ai</a></footer>`;
  vi.resetModules();
  await import('../src/phone/phone.ts');
  await settle();
}

const screen = () => document.querySelector('main')!.textContent;
const kept = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');

async function answer(option: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button.option')].find(
    (b) => b.textContent === option,
  )!;
  button.click();
  document.querySelector<HTMLButtonElement>('button.send')!.click();
  await settle();
}

/** Join the session live now, from the screen a phone from an earlier one is shown. */
async function join() {
  expect(screen()).toContain('A new session started.');
  [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((b) => b.textContent === 'Join this session')!
    .click();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date('2026-10-20T09:00:00Z'),
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  history.replaceState(null, '', `/${CODE}`);
  localStorage.clear();
  sessionStorage.clear();
  [asked, answers, streams, state, down] = [[], [], [], { live: false }, false];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`);
    if (down) return new Response('Bad gateway', { status: 502 });
    if (init?.method !== 'POST') return Response.json(state);
    const answer = JSON.parse(String(init.body));
    answers.push(answer);
    const taken = state.live && answer.show === state.show;
    return new Response(taken ? null : 'This poll has closed.', { status: taken ? 202 : 409 });
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the phone page', () => {
  it('asks a phone from an earlier session to join the next, and follows it once it does', async () => {
    state = live('show-1', null);
    await open();
    expect(screen()).toBe('Waiting for the next poll…');
    // The session ends: the tab says so, rather than nothing is live.
    streams.at(-1)!.tell({ live: false });
    expect(screen()).toBe('This session has ended.Thanks for taking part.');
    // The next room's session, with a poll open: the phone asks before it takes part.
    state = live('show-2');
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(screen()).toBe(
      'A new session started.A poll is open. Join to answer it.Join this session',
    );
    expect(asked.filter((a) => a.includes('/events'))).toEqual([`GET /${CODE}/events?was=show-1`]);
    // Reloaded, the tab still knows where it came from.
    await open();
    expect(screen()).toContain('A new session started.');
    await join();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
    expect(asked.at(-1)).toBe(`GET /${CODE}/events?was=show-2`);
    // A phone new to the deck takes part at once.
    sessionStorage.clear();
    await open();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
  });

  it('keeps what it sent while a later session it hasn’t joined is live, for the presenter may continue its own', async () => {
    state = live('show-1');
    await open();
    await answer('Tea');
    const participant = answers[0]!.participant;
    // A new session, which the phone hasn't joined: what it sent in its own stays.
    streams.at(-1)!.tell(live('show-2'));
    expect(screen()).toContain('A new session started.');
    expect(kept()).toMatchObject({ show: 'show-1', participant, sent: ['drink'] });
    // The presenter continues the phone's session instead: sent, as it was, under the same id.
    state = live('show-1');
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(screen()).toBe('Sent');
    expect(kept()).toMatchObject({ show: 'show-1', participant });
    // Joined, a later session starts it afresh.
    streams.at(-1)!.tell(live('show-3'));
    await join();
    expect(kept()).toBeNull();
  });

  it('makes its id with its first answer, and keeps it for the rest of the show', async () => {
    state = live('show-1');
    await open();
    expect(kept()).toBeNull();
    // The notice whole until the phone has sent an answer.
    expect(document.body.classList.contains('answered')).toBe(false);
    await answer('Tea');
    expect(screen()).toBe('Sent');
    const participant = answers[0]!.participant;
    expect(participant).toMatch(UUID);
    expect(kept()).toMatchObject({ show: 'show-1', participant, sent: ['drink'] });

    // A reload within the show: still sent, and nothing sent again.
    await open();
    expect(screen()).toBe('Sent');
    expect(answers).toHaveLength(1);
    // Answered: the notice's first line has been read.
    expect(document.body.classList.contains('answered')).toBe(true);
    // The next question, in the same show: the same id.
    streams.at(-1)!.tell(live('show-1', poll('food')));
    await answer('Coffee');
    expect(answers.map((a) => [a.activity, a.participant])).toEqual([
      ['drink', participant],
      ['food', participant],
    ]);
  });

  it('forgets it all when another show is live: the next answer has another id', async () => {
    state = live('show-1', { id: 'wish', kind: 'text', fields: [{ id: 'w', label: 'W', max: 9 }] });
    await open();
    const field = document.querySelector('input')!;
    field.value = 'More';
    field.dispatchEvent(new Event('input'));
    // A draft is kept for the show, and makes no id: only an answer does.
    expect(kept()).toMatchObject({ show: 'show-1', drafts: { wish: { w: 'More' } } });
    expect(kept().participant).toBeUndefined();
    streams.at(-1)!.tell(live('show-1'));
    await answer('Tea');
    const first = answers[0]!.participant;

    streams.at(-1)!.tell(live('show-2'));
    expect(screen()).not.toContain('Sent');
    // Joined, what it kept for the last session goes.
    await join();
    expect(kept()).toBeNull();
    await answer('Coffee');
    expect(answers[1]!.participant).toMatch(UUID);
    expect(answers[1]!.participant).not.toBe(first);
    expect(kept()).toMatchObject({ show: 'show-2', sent: ['drink'], drafts: {} });
  });

  it('sends the session with each answer; refused in a session that is over, it joins the next and answers there afresh', async () => {
    state = live('show-1');
    await open();
    await answer('Tea');
    expect(answers[0]).toMatchObject({ show: 'show-1', activity: 'drink' });
    const first = answers[0]!.participant;

    // The next question; the presenter starts a new session before the phone hears of it.
    streams.at(-1)!.tell(live('show-1', poll('food')));
    state = live('show-2', poll('food'));
    await answer('Coffee');
    await settle();
    // Refused in the show that is over: the phone asks what is open, and forgets that show.
    expect(answers[1]).toMatchObject({ show: 'show-1', participant: first, activity: 'food' });
    // A new session is joined first, then answered afresh: in the next show, with an id of its own.
    await join();
    expect(kept()).toBeNull();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
    await answer('Coffee');
    expect(answers[2]).toMatchObject({ show: 'show-2', activity: 'food' });
    expect(answers[2]!.participant).toMatch(UUID);
    expect(answers[2]!.participant).not.toBe(first);
    expect(screen()).toBe('Sent');
    expect(kept()).toMatchObject({
      show: 'show-2',
      participant: answers[2]!.participant,
      sent: ['food'],
    });
  });

  it('takes the notice’s first line away once it has sent an answer in the show, and gives it back in another', async () => {
    const answered = () => document.body.classList.contains('answered');
    state = live('show-1');
    await open();
    expect(answered()).toBe(false);
    // Picked, not sent yet: the notice stays whole.
    document.querySelector<HTMLButtonElement>('button.option')!.click();
    expect(answered()).toBe(false);
    await answer('Tea');
    expect(answered()).toBe(true);
    // A new session, joined: nothing sent in it yet.
    streams.at(-1)!.tell(live('show-2'));
    await join();
    expect(answered()).toBe(false);
    await answer('Coffee');
    expect(answered()).toBe(true);
    // Reloaded in the same show: still answered.
    await open();
    expect(answered()).toBe(true);
    // Opened again with what it kept of a show that is over, sent there: not answered here.
    state = live('show-3');
    await open();
    await join();
    expect(answered()).toBe(false);
    // A form: typing keeps a draft, which isn't an answer.
    streams
      .at(-1)!
      .tell(
        live('show-3', { id: 'wish', kind: 'text', fields: [{ id: 'w', label: 'W', max: 9 }] }),
      );
    const field = document.querySelector('input')!;
    field.value = 'More';
    field.dispatchEvent(new Event('input'));
    expect(answered()).toBe(false);
  });

  it('forgets it 3 hours after the page was last open, and not while it stays open', async () => {
    state = live('show-1');
    await open();
    await answer('Tea');
    const participant = answers[0]!.participant;

    // Open for four hours: what it keeps lasts on.
    await vi.advanceTimersByTimeAsync(4 * HOUR);
    expect(kept().participant).toBe(participant);
    expect(kept().until).toBeGreaterThan(Date.now() + 3 * HOUR - MINUTE);
    // Closed, and opened again within 3 hours, twice: 3 hours from when it was last open.
    for (let i = 0; i < 2; i++) {
      vi.setSystemTime(Date.now() + 2 * HOUR);
      await open();
      expect(screen()).toBe('Sent');
    }

    // Closed for longer: gone as the page opens, before anything else.
    vi.setSystemTime(Date.now() + 3 * HOUR + MINUTE);
    await open();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
    expect(kept()).toBeNull();
    await answer('Tea');
    expect(answers[1]!.participant).not.toBe(participant);
  });

  it('removes what has expired, for any deck, and leaves the rest', async () => {
    const later = Date.now() + HOUR;
    const other = (until: number) => JSON.stringify({ show: 's', until, sent: [], drafts: {} });
    localStorage.setItem('tobos:phone:654321', other(Date.now() - 1));
    localStorage.setItem('tobos:phone:111111', other(later));
    localStorage.setItem('tobos:phone:222222', 'not what the page keeps');
    localStorage.setItem('something:else', 'kept');
    await open();
    expect(Object.keys(localStorage).sort()).toEqual(['something:else', 'tobos:phone:111111']);
  });

  it('puts the join code in the objection’s mail, and the id once there is one', async () => {
    const body = () =>
      decodeURIComponent(document.querySelector<HTMLAnchorElement>('a[data-object]')!.href);
    state = live('show-1');
    await open();
    const mail = 'mailto:hey@tobos.ai?subject=Delete my answers&body=Please delete my answers.';
    expect(body()).toBe(`${mail}\r\n\r\nJoin code: ${CODE}`);
    await answer('Tea');
    const id = answers[0]!.participant;
    expect(body()).toBe(`${mail}\r\n\r\nJoin code: ${CODE}\r\nThis phone's random number: ${id}`);
    await open('de');
    expect(body()).toContain(
      `&body=Bitte löschen Sie meine Antworten.\r\n\r\nCode: ${CODE}\r\n` +
        `Zufallszahl dieses Handys: ${id}`,
    );
  });

  it('has what it sent in a session back when the presenter continues it after the phone joined the next', async () => {
    state = live('show-1');
    await open();
    await answer('Tea');
    const participant = answers[0]!.participant;
    // The next session, joined, with nothing sent in it yet.
    streams.at(-1)!.tell(live('show-2'));
    await join();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
    // The presenter continues the first instead: the phone joins it again, and has sent there.
    streams.at(-1)!.tell(live('show-1'));
    await join();
    expect(screen()).toBe('Sent');
    expect(kept()).toMatchObject({ show: 'show-1', participant, sent: ['drink'] });
  });

  it('says the session ended when presenting stops with a poll open, not that the poll closed', async () => {
    state = live('show-1');
    await open();
    expect(screen()).toContain('Tea or coffee?');
    streams.at(-1)!.tell({ live: false });
    expect(screen()).toBe('This session has ended.Thanks for taking part.');
    // A poll that closed before the stop: the session's end says so all the same.
    state = live('show-1');
    await vi.advanceTimersByTimeAsync(2000);
    streams.at(-1)!.tell(live('show-1', null));
    expect(screen()).toBe('This poll has closed.');
    streams.at(-1)!.tell({ live: false });
    expect(screen()).toBe('This session has ended.Thanks for taking part.');
  });

  it('says the session ended when one it never joined stops, not that its poll closed', async () => {
    state = live('show-1', null);
    await open();
    streams.at(-1)!.tell(live('show-2'));
    expect(screen()).toContain('A new session started.');
    // Not joined, the phone looks rather than follows: the next look finds the session over.
    state = { live: false };
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(screen()).toBe('This session has ended.Thanks for taking part.');
  });

  it('waits for the next poll in a session it joins, not that the last one closed', async () => {
    state = live('show-1');
    await open();
    streams.at(-1)!.tell(live('show-1', null));
    expect(screen()).toBe('This poll has closed.');
    streams.at(-1)!.tell(live('show-2', null));
    await join();
    expect(screen()).toBe('Waiting for the next poll…');
  });

  it('has the session back within seconds when Present goes on in it soon after a stop', async () => {
    state = live('show-1', null);
    await open();
    streams.at(-1)!.tell({ live: false });
    expect(screen()).toBe('This session has ended.Thanks for taking part.');
    state = live('show-1');
    await vi.advanceTimersByTimeAsync(2000);
    expect(screen()).toContain('Tea or coffee?');
  });

  it('sends again, once its poll is back, an answer refused while the server restarted', async () => {
    state = live('show-1');
    await open();
    streams.at(-1)!.connect(state);
    down = true;
    await answer('Tea');
    expect(answers).toEqual([]);
    expect(screen()).toContain("That couldn't be sent.");

    // Back, before the presenter: the phone sees nothing live, and looks again soon.
    down = false;
    streams.at(-1)!.drop();
    await vi.advanceTimersByTimeAsync(1000);
    streams.at(-1)!.connect({ live: false });
    expect(screen()).toBe('This poll has closed.');
    state = live('show-1');
    await vi.advanceTimersByTimeAsync(2000);
    await settle();
    // Sent by itself, with the id of the try the server never took, so it counts once.
    expect(answers).toEqual([expect.objectContaining({ show: 'show-1', activity: 'drink' })]);
    expect(screen()).toBe('Sent');

    // Refused by the server back before the presenter (409): sent again the same way.
    streams.at(-1)!.tell(live('show-1', poll('food')));
    state = { live: false };
    await answer('Coffee');
    expect(screen()).toBe('This poll has closed.');
    state = live('show-1', poll('food'));
    await vi.advanceTimersByTimeAsync(2000);
    await settle();
    expect(answers.slice(1)).toEqual([
      expect.objectContaining({ activity: 'food' }),
      expect.objectContaining({ activity: 'food', id: answers[1]!.id }),
    ]);
    expect(screen()).toBe('Sent');
  });

  it('forgets an answer the restart refused when another session is live once it is back', async () => {
    state = live('show-1');
    await open();
    streams.at(-1)!.connect(state);
    down = true;
    await answer('Tea');
    down = false;
    streams.at(-1)!.drop();
    await vi.advanceTimersByTimeAsync(1000);
    streams.at(-1)!.connect(live('show-2'));
    await settle();
    expect(answers).toEqual([]);
    await join();
    expect(screen()).toBe('Tea or coffee?TeaCoffeeSend');
  });

  it('woken while live, it follows afresh: asleep, its stream heard nothing', async () => {
    state = live('show-1');
    await open();
    const asleep = streams.at(-1)!;
    // The room moved on while the phone slept, and its stream, as iOS left it, never said so.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(asleep.readyState).toBe(FakeEventSource.CLOSED);
    const awake = streams.at(-1)!;
    expect(awake).not.toBe(asleep);
    // The server answers a new stream with the state.
    awake.tell(live('show-1', { ...poll('food'), prompt: 'Lunch?' }));
    expect(screen()).toContain('Lunch?');
  });
});
