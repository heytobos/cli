// @vitest-environment jsdom
/**
 * Following pushes (live.ts): a push that lands after the page was made and before its stream
 * opened is published to no one, as the server sends nothing on connect; once the stream is open,
 * the latest manifest says whether one was missed. So does a stream open again after a gap.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// live.ts's neighbours that need Svelte's compiler or touch the page's registry: not under test.
vi.mock('../src/responses.svelte.ts', () => ({ setActivities: () => {} }));
vi.mock('../src/registry.ts', () => ({ setMedia: () => {} }));

const { follow } = await import('../src/viewer/live.ts');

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
  it('takes a version pushed between the page being made and its stream opening', async () => {
    // The page is made at r1; r2 lands before its stream opens, published to no one.
    const update = vi.fn(async () => 'same' as const);
    const player = { update } as never;
    const config = { deck: 'd', rev: 'r1', outline: 1, events: 'events', manifestUrl: 'm.json' };
    head = { rev: 'r2', outline: 1 };
    const stop = follow(config as never, () => [player]);
    FakeSource.made[0]!.emit('open');
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    stop();
  });

  it('asks once the stream is open, and changes nothing when nothing was missed', async () => {
    const update = vi.fn(async () => 'same' as const);
    const player = { update } as never;
    const config = { deck: 'd', rev: 'r1', outline: 1, events: 'events', manifestUrl: 'm.json' };
    head = { rev: 'r1', outline: 1 };
    const stop = follow(config as never, () => [player]);
    expect(fetch).not.toHaveBeenCalled();
    FakeSource.made[0]!.emit('open');
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    // Open again after a gap, with a push missed meanwhile: it is taken.
    head = { rev: 'r2', outline: 1 };
    FakeSource.made[0]!.emit('open');
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    stop();
  });
});
