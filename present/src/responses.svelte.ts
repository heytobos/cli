/**
 * What the room has answered, followed from the server. Print, render and a link that isn't a
 * presenter's have zeros: it is live data, which the position can't recreate.
 */
import type { Activity, SharedManifest } from '@tobos/deck/types';
import type { Results } from './activities.ts';
import { listen } from './viewer/events.ts';

/** One activity's responses in the current session. */
export interface Responses {
  /** The most phones that had the join link open at once this session, never fewer than answered. */
  readonly joined: number;
  readonly answered: number;
  /** Multiple choice's responses per option, in the order the scene declares them; else empty. */
  readonly counts: number[];
}

const results = $state<Results>({ show: null, joined: 0, activities: {} });
let declared = new Map<string, Activity>();

/** The deck's activities, so a poll nobody answered yet has a zero per option. */
export function setActivities(manifest: SharedManifest) {
  declared = new Map(
    manifest.chapters.flatMap((c) =>
      c.scenes.flatMap((s) => (s.activity ? [[s.activity.id, s.activity] as const] : [])),
    ),
  );
}

/** The current session's responses: reactive, for a scene or the presenter's view. */
export function liveResults(): Readonly<Results> {
  return results;
}

/** The room's responses to an activity of this deck in the current session. Call during component setup. */
export function useResponses(id: string): Responses {
  return {
    get joined() {
      return results.joined;
    },
    get answered() {
      return results.activities[id]?.answered ?? 0;
    },
    get counts() {
      const counts = results.activities[id]?.counts;
      const activity = declared.get(id);
      if (activity?.kind !== 'choice') return [];
      return activity.options.map((_, i) => counts?.[i] ?? 0);
    },
  };
}

/** Follow the room's results on the window's stream (events.ts) until the returned function runs. */
export function followResponses(url: string): () => void {
  return listen(url, 'results', (data) => {
    const next = JSON.parse(data) as Results;
    results.show = next.show;
    results.joined = next.joined;
    results.activities = next.activities;
  });
}
