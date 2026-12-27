import type { SharedManifest } from '@tobos/deck';
import type { JoinInfo } from '../registry.ts';

const VIEWS = ['deck', 'audience', 'presenter', 'print', 'render', 'sheet'] as const;
export type View = (typeof VIEWS)[number];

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
  /** The deck's page, for someone who may edit the deck: it says when an animation crashed. */
  edits?: true;
  /** A share link's page, for people outside the deck's account: never presented, never in sync. */
  shared?: {
    pdf?: string;
    /** By scene id. */
    captions?: Record<string, string>;
  };
}

/** The view a link's `view` asks for. A share link is only ever clicked through, or printed. */
export function viewOf(value: string | null, shared: boolean): View {
  if (shared) return value === 'print' ? 'print' : 'deck';
  return VIEWS.find((view) => view === value) ?? 'deck';
}

/** The projector's window at `hash`: at its own link, or, in a static folder, this page's audience view. */
export function projectorUrl(config: ViewerConfig, hash: string): string {
  if (config.projector) return `${config.projector}${hash}`;
  const url = new URL(location.href);
  url.searchParams.set('view', 'audience');
  url.hash = hash;
  return url.href;
}
