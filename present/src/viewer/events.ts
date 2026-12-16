/**
 * The window's one stream from the server (`config.events`): every link's pushes, to a show's
 * windows the room's `results` too, and to the presenter's view the speaker's notes (`note-texts`) and the
 * `session` the room's answers go into. It opens with the first listener and closes with the last.
 */
import { stream } from './stream.ts';

type Listener = (data: string) => void;

const TYPES = ['push', 'head', 'results', 'note-texts', 'session'] as const;
export type EventType = (typeof TYPES)[number];

const listeners = new Map<EventType, Set<Listener>>(TYPES.map((type) => [type, new Set()]));
/** Latest payload seen per event type on the active stream, replayed to late-mounting listeners. */
const latest = new Map<EventType, string>();
/** Told each time the stream opens again after a gap; with `first` (the value), when it first opens too. */
const reopened = new Map<() => void, boolean>();
let opened = false;
let stop: (() => void) | undefined;

/** Listen for one type of event on `url`, the window's stream: until the returned function runs. */
export function listen(
  url: string,
  type: EventType,
  listener: Listener,
  onReopen?: () => void,
  first = false,
): () => void {
  listeners.get(type)!.add(listener);
  if (onReopen) reopened.set(onReopen, first);
  const hadStream = stop !== undefined;
  stop ??= stream(
    url,
    Object.fromEntries(
      TYPES.map((t) => [
        t,
        (data: string) => {
          latest.set(t, data);
          listeners.get(t)!.forEach((l) => l(data));
        },
      ]),
    ),
    (again) => {
      opened = true;
      reopened.forEach((fFirst, f) => (again || fFirst) && f());
    },
  );
  if (hadStream) {
    const cached = latest.get(type);
    if (cached !== undefined) listener(cached);
    if (onReopen && first && opened) onReopen();
  }
  return () => {
    listeners.get(type)!.delete(listener);
    if (onReopen) reopened.delete(onReopen);
    if ([...listeners.values()].every((set) => set.size === 0)) {
      stop?.();
      stop = undefined;
      opened = false;
      latest.clear();
    }
  };
}
