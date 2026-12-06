import type { Running } from '../timeline.ts';
import type { View } from './config.ts';

/**
 * The presenter's view and the audience of one deck stay on the same beat. No other window joins:
 * a deck's page, open twice, or beside a show, keeps its own.
 * Either can drive; a window that opens or reloads mid-talk adopts the current beat, and picks up
 * what the other has running there, as far in as it is: a reload doesn't start a loop over. Only
 * that answer says what runs: the two start each animation together on their own.
 * Every message names its window's view, so a presenter opened after the audience knows the deck
 * is being presented. The audience plays the animations as the presenter's view says, which a
 * window that opens hears with the beat. A step forward finishes what plays in both: with the move,
 * or on the last beat, which has none, by a message of its own.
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
  /** The presenter's switch: whether the audience plays the animations. */
  | { kind: 'animate'; on: boolean }
  | { kind: 'bye' }
);

export interface WindowSync {
  publish(at: BeatRef): void;
  end(): void;
  /** A step forward found nowhere to go: the other window finishes what plays too. */
  finish(): void;
  /** Fullscreen, asked for from another window, was refused here. */
  refused(): void;
  /** The presenter's view: whether the audience plays the animations. */
  animate(on: boolean): void;
  close(): void;
}

export function joinWindows(
  deck: string,
  view: View,
  handlers: {
    /**
     * Another window's beat, a hidden scene's too; answering this window's hello, with what runs
     * there, to pick up once the beat is on screen: as it was at `since` (performance.now()).
     */
    onState: (at: BeatRef, pickUp?: { running: Running; since: number }) => void;
    onEnd?: () => void;
    /** The other window stepped forward on the last beat: finish what plays. */
    onFinish?: () => void;
    /** Whether an audience window is open, as it changes. */
    onAudience?: (open: boolean) => void;
    /** The audience refused fullscreen to a key press in this window. */
    onRefused?: () => void;
    /** A presenter's view opened, or reloaded. */
    onPresenter?: () => void;
    /** The presenter's view turned the audience's animations on or off. */
    onAnimate?: (on: boolean) => void;
    /** The presenter's view: its switch, which a window that opens hears with the beat. */
    animating?: () => boolean;
    current: () => BeatRef | null;
    /** What runs at the current beat, for a window that opens or reloads. */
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
      // read, a window busy loading maybe a while. Bounded, should the clock be set meanwhile.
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
