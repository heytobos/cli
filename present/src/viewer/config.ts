import type { SharedManifest } from '@tobos/deck';
import type { JoinInfo } from '../registry.ts';

export type View = 'deck' | 'audience' | 'presenter' | 'print' | 'render' | 'sheet';

/** What the viewer page passes to start(). */
export interface ViewerConfig {
  /** Names the channel the deck's windows share while it is presented. */
  deck: string;
  rev: string;
  /** The version of the deck's outline joined into the manifest, which changes with no new `rev`. */
  outline?: number;
  manifest: SharedManifest;
  /** A pre-bundled module exporting all initial scenes of `rev` in one request. */
  bundle?: string;
  /** The window's server-sent events (events.ts); absent in a static folder (the e2e suite's fixture). */
  events?: string;
  /** Where the latest manifest is, for live follow. */
  manifestUrl?: string;
  /** The server pushes the current `{ rev, outline }` on SSE open, skipping the initial manifest fetch. */
  pushOnOpen?: boolean;
  /** The deck's page in the app, where the presenter goes back to when presenting stops. */
  home?: string;
  /** Once the deck has a poll. */
  join?: JoinInfo;
  /** The room's answers come on `events`: the presenter's window, the projector's, the deck page's preview. */
  answers?: true;
  /** Where the presenter reports where they are, that presenting stopped, or a new session. */
  live?: string;
  /** The projector's link, which the presenter's view opens it with. */
  projector?: string;
  /**
   * For someone who may edit the deck: where the presenter's view saves a scene's notes, and how
   * long they may be.
   */
  notes?: { url: string; limit: number };
  /** A share link's page, for people outside the deck's account: never presented, never in sync. */
  shared?: {
    pdf?: string;
    /** By scene id. */
    captions?: Record<string, string>;
  };
}

/** The view the URL asks for. A share link is only ever clicked through, or printed. */
export function viewFromUrl(shared = false): View {
  const view = new URLSearchParams(location.search).get('view');
  if (shared) return view === 'print' ? 'print' : 'deck';
  return view === 'audience' ||
    view === 'presenter' ||
    view === 'print' ||
    view === 'render' ||
    view === 'sheet'
    ? view
    : 'deck';
}

const WINDOW_MS = 10_000;
const MOST = 90;
const writtenAt: number[] = [];
let waiting: string | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

/**
 * The position in the address bar. Safari throws past 100 changes to it in 10 seconds, which an
 * arrow key held down reaches in three: past 90, a move waits for room, and of those waiting only
 * the last is written.
 */
export function showHash(hash: string) {
  waiting = hash;
  const now = Date.now();
  while (writtenAt.length > 0 && now - writtenAt[0]! >= WINDOW_MS) writtenAt.shift();
  if (writtenAt.length >= MOST) {
    retry ??= setTimeout(
      () => {
        retry = undefined;
        if (waiting !== undefined) showHash(waiting);
      },
      writtenAt[0]! + WINDOW_MS - now,
    );
    return;
  }
  waiting = undefined;
  if (location.hash === hash) return;
  writtenAt.push(now);
  try {
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  } catch {
    // A limit of the browser's own: the next move writes it.
  }
}

/** The projector's window at `hash`: at its own link, or, in a static folder, this page's audience view. */
export function projectorUrl(config: ViewerConfig, hash: string): string {
  if (config.projector) return `${config.projector}${hash}`;
  const url = new URL(location.href);
  url.searchParams.set('view', 'audience');
  url.hash = hash;
  return url.href;
}
