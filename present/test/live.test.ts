// @vitest-environment jsdom
/**
 * Following pushes (live.ts): a push that lands after the page was made and before its stream
 * opened is published to no one; the `head` the server sends on every connection says whether one
 * was missed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// live.ts's neighbours that need Svelte's compiler or touch the page's registry: not under test.
vi.mock('../src/responses.svelte.ts', () => ({ setActivities: () => {} }));
vi.mock('../src/registry.ts', () => ({ setMedia: () => {} }));

const { follow } = await import('../src/viewer/live.ts');
const { listen } = await import('../src/viewer/events.ts');

/** EventSource as the browser has it, driven by the test. */
class FakeSource {
  static CLOSED = 2;
  static made: FakeSource[] = [];
  readyState = 1;
  listeners = new Map<string, ((event: unknown) => void)[]>();
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSource.made.push(this);
  }
  addEventListener(type: string, fn: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data?: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data });
  }
  close() {
    this.readyState = 2;
  }
}

/** The server: its head now, which manifest.json answers with. */
let head = { rev: 'r1', outline: 1 };
const manifest = (rev: string, outline: number) => ({
  rev,
  outline,
  title: 't',
  chapters: [],
  imports: {},
  styles: [],
  media: {},
  linked: true,
});

beforeEach(() => {
  FakeSource.made = [];
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(manifest(head.rev, head.outline)))),
  );
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('follow', () => {
  it('fetches the manifest only when the head on a connection is a newer one', async () => {
    const update = vi.fn(async () => 'same' as const);
    const player = { update } as never;
    const config = { deck: 'd', rev: 'r1', outline: 1, events: 'events', manifestUrl: 'm.json' };
    head = { rev: 'r1', outline: 1 };
    const stop = follow(config as never, () => [player]);
    FakeSource.made[0]!.emit('open');
    FakeSource.made[0]!.emit('head', JSON.stringify({ rev: 'r1', outline: 1 }));
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    // A newer head on open triggers catch-up.
    head = { rev: 'r2', outline: 1 };
    FakeSource.made[0]!.emit('head', JSON.stringify({ rev: 'r2', outline: 1 }));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    // Open again after a drop, with a push missed meanwhile.
    head = { rev: 'r3', outline: 1 };
    FakeSource.made[0]!.emit('open');
    FakeSource.made[0]!.emit('head', JSON.stringify(head));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(2);
    stop();
  });

  it('replays initial note-texts, session, and head events to late-mounting presenter listeners', async () => {
    // Simulates followResponses() opening the stream before lazy-loaded Presenter.svelte mounts.
    const stopResults = listen('events-late', 'results', () => {});
    FakeSource.made[0]!.emit('open');
    FakeSource.made[0]!.emit('note-texts', JSON.stringify({ s1: 'Speaker note' }));
    FakeSource.made[0]!.emit('session', JSON.stringify({ id: 'sess-1', now: 1234 }));
    FakeSource.made[0]!.emit('head', JSON.stringify({ rev: 'r2', outline: 1 }));

    const gotNotes = vi.fn();
    const gotSession = vi.fn();
    const update = vi.fn(async () => 'same' as const);
    const player = { update } as never;
    head = { rev: 'r2', outline: 1 };

    const stopNotes = listen('events-late', 'note-texts', gotNotes);
    const stopSession = listen('events-late', 'session', gotSession);
    const stopFollow = follow(
      {
        deck: 'd',
        rev: 'r1',
        outline: 1,
        events: 'events-late',
        manifestUrl: 'm.json',
      } as never,
      () => [player],
    );
    await settle();

    expect(gotNotes).toHaveBeenCalledWith(JSON.stringify({ s1: 'Speaker note' }));
    expect(gotSession).toHaveBeenCalledWith(JSON.stringify({ id: 'sess-1', now: 1234 }));
    expect(update).toHaveBeenCalledTimes(1);

    stopFollow();
    stopSession();
    stopNotes();
    stopResults();
  });
});
