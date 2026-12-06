import type { Running } from '../timeline.ts';
import type { View } from './config.ts';

/**
 * The presenter's view and the audience of one deck stay on the same beat; no other window joins.
 * Either can drive; a window that opens or reloads mid-talk adopts the current beat, and picks up
 * what the other has running there. Every message names its window's view, so a presenter opened
 * after the audience knows the deck is being presented.
 */
export interface BeatRef {
  scene: string;
  beat: string;
}

type Message = { from: string; view: View } & (
  | { kind: 'hello' }
  /** The answer to a hello from a window that has no beat yet. */
  | { kind: 'here' }
  /** The beat; answering a hello, with what runs there (Stage.running), taken at `sent`. */
  | { kind: 'state'; at: BeatRef; time: number; running?: Running; sent?: number }
  | { kind: 'end' }
  /** A step forward on the last beat, which has nowhere to go: what plays there finishes. */
  | { kind: 'finish' }
  /** The audience refused fullscreen to a key press elsewhere: it needs a click of its own. */
  | { kind: 'refused' }
  | { kind: 'animate'; on: boolean }
  | { kind: 'bye' }
);

export interface WindowSync {
  publish(at: BeatRef): void;
  end(): void;
  finish(): void;
  refused(): void;
  animate(on: boolean): void;
  close(): void;
}

export function joinWindows(
  deck: string,
  view: View,
  handlers: {
    /** Another window's beat; answering this window's hello, with what runs there, as it was at `since`. */
    onState: (at: BeatRef, pickUp?: { running: Running; since: number }) => void;
    onEnd?: () => void;
    onFinish?: () => void;
    onAudience?: (open: boolean) => void;
    onRefused?: () => void;
    onPresenter?: () => void;
    onAnimate?: (on: boolean) => void;
    /** The presenter's view: its switch, which a window that opens hears with the beat. */
    animating?: () => boolean;
    current: () => BeatRef | null;
    running?: () => Running | null;
  },
): WindowSync {
  if (!('BroadcastChannel' in window))
    return { publish() {}, end() {}, finish() {}, refused() {}, animate() {}, close() {} };
  const me = Math.random().toString(36).slice(2);
  const channel = new BroadcastChannel(`tobos:${deck}`);
  let lastTime = 0;
  const audiences = new Set<string>();
  const send = (message: Message) => channel.postMessage(message);
  channel.onmessage = (event: MessageEvent<Message>) => {
    const message = event.data;
    if (!message || message.from === me) return;
    if (message.view === 'audience') {
      const had = audiences.size > 0;
      if (message.kind === 'bye') audiences.delete(message.from);
      else audiences.add(message.from);
      if (had !== audiences.size > 0) handlers.onAudience?.(audiences.size > 0);
    }
    if (message.kind === 'hello') {
      if (message.view === 'presenter') handlers.onPresenter?.();
      // The animations before the beat, so the window that opens moves to it as they say.
      const on = handlers.animating?.();
      if (on !== undefined) send({ kind: 'animate', from: me, view, on });
      const at = handlers.current();
      const running = handlers.running?.() ?? undefined;
      if (at)
        send({ kind: 'state', from: me, view, at, time: lastTime, running, sent: Date.now() });
      else send({ kind: 'here', from: me, view });
    } else if (message.kind === 'state') {
      if (message.time < lastTime) return;
      lastTime = message.time;
      // Both windows read one computer's clock: the answer's age is how long it waited to be
      // read. Bounded, should the clock be set meanwhile.
      const age = Math.min(Math.max(Date.now() - (message.sent ?? Date.now()), 0), 5000);
      const pickUp = message.running && {
        running: message.running,
        since: performance.now() - age,
      };
      handlers.onState(message.at, pickUp);
    } else if (message.kind === 'end') handlers.onEnd?.();
    else if (message.kind === 'finish') handlers.onFinish?.();
    else if (message.kind === 'refused' && message.view === 'audience') handlers.onRefused?.();
    else if (message.kind === 'animate' && message.view === 'presenter')
      handlers.onAnimate?.(message.on);
  };
  const hello = () => send({ kind: 'hello', from: me, view });
  const bye = () => send({ kind: 'bye', from: me, view });
  hello();
  window.addEventListener('pageshow', hello);
  window.addEventListener('pagehide', bye);
  return {
    publish(at) {
      lastTime = Date.now();
      send({ kind: 'state', from: me, view, at, time: lastTime });
    },
    end() {
      send({ kind: 'end', from: me, view });
    },
    finish() {
      send({ kind: 'finish', from: me, view });
    },
    refused() {
      send({ kind: 'refused', from: me, view });
    },
    animate(on) {
      send({ kind: 'animate', from: me, view, on });
    },
    close() {
      bye();
      window.removeEventListener('pageshow', hello);
      window.removeEventListener('pagehide', bye);
      channel.close();
    },
  };
}
