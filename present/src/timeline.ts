import { gsap } from 'gsap';
import type { Beat, Query } from './index.ts';

const scenes = new WeakMap<gsap.core.Timeline, SceneTimeline>();

/** Whether the scene timeline that holds this animation is playing a step forward, not being sought. */
export function playingForward(animation: gsap.core.Animation): boolean {
  for (let parent = animation.parent; parent; parent = parent.parent) {
    const scene = scenes.get(parent);
    if (scene) return scene.playing;
  }
  return false;
}

/** A sound that plays on from the beat that starts it up to, not including, the one it stops at. */
export interface Span {
  start(): void;
  /** Resolves once it is silent. */
  stop(fade: boolean): Promise<void>;
}

/**
 * Add a span to the scene `tl` is the timeline of, while one of its beats' `enter` runs. False
 * where `until` names no later beat of the scene.
 */
export function addSpan(tl: gsap.core.Timeline, until: string, span: Span): boolean {
  const scene = scenes.get(tl);
  return scene ? scene.addSpan(until, span) : false;
}

/** A sound playing on, or a loop: it runs while the scene is at a beat from `first` up to, not including, `until`. */
interface Range {
  first: number;
  until: number;
  /** `stepped`: a step forward, heard, played into the beat. */
  inside(beat: number, stepped: boolean): void;
  outside(): void;
  kill(): void;
}

interface LoopRange extends Range {
  loop: gsap.core.Timeline;
}

/** Told of an animation that crashed, by the id of the beat it is in, once for each error. */
export type Crashed = (beat: string, error: unknown) => void;

const said: Crashed = (beat, error) =>
  console.error(`[tobos] beat "${beat}": an animation crashed`, error);

const contained = new WeakSet<gsap.core.Animation>();
const CALLBACKS = ['onStart', 'onUpdate', 'onRepeat', 'onComplete', 'onReverseComplete'] as const;

/**
 * GSAP renders an animation that throws again at each frame and each seek, and what is due after
 * it in the same render never comes. So each that `timeline` holds, and itself, throws no further
 * than its own render: a tween is switched off where it stands, its time kept, so a timeline's
 * length and labels stay; a timeline, which throws only in its callbacks, goes on without them.
 */
function contain(timeline: gsap.core.Timeline, crashed: (error: unknown) => void) {
  for (const child of timeline.getChildren(false)) {
    if (child instanceof gsap.core.Timeline) {
      contain(child, crashed);
      continue;
    }
    // A staggered tween holds a timeline of its own, a tween for each target.
    const inner = (child as { timeline?: gsap.core.Timeline }).timeline;
    if (inner) contain(inner, crashed);
    guard(child, (error) => {
      child.render = () => child;
      crashed(error);
      // What it made as it threw, GSAP leaves in its timeline.
      contain(timeline, crashed);
    });
  }
  guard(timeline, (error, ...args) => {
    crashed(error);
    if (!CALLBACKS.some((name) => timeline.eventCallback(name))) return;
    for (const name of CALLBACKS) timeline.eventCallback(name, null);
    timeline.render(args[0], args[1], true);
  });
}

function guard(
  animation: gsap.core.Animation,
  threw: (error: unknown, ...args: Parameters<gsap.core.Animation['render']>) => void,
) {
  if (contained.has(animation)) return;
  contained.add(animation);
  const render = animation.render;
  animation.render = function (...args) {
    try {
      return render.apply(animation, args);
    } catch (error) {
      threw(error, ...args);
      return animation;
    }
  };
}

/** What a scene has running, and how far in, for another window showing the same beat to pick up. */
export interface Running {
  /** Seconds into the animation into the beat shown, while a step forward still plays it. */
  step: number | null;
  /** Each loop's time in seconds, in the order the scene's beats declare them: null where it waits. */
  loops: (number | null)[];
}

/**
 * One scene's beats as one paused GSAP timeline, with a label after each beat's animation.
 * Stepping forward tweens the playhead to the next label; everything else seeks. A beat's loop
 * repeats on a timeline of its own: seeking would reach no label past one that runs for ever.
 */
export class SceneTimeline {
  readonly timeline: gsap.core.Timeline;
  private labels: string[] = [];
  private tween: gsap.core.Tween | null = null;
  private ids: string[];
  private building = -1;
  private ranges: Range[] = [];
  private loopRanges: LoopRange[] = [];
  private loopsBy = new Map<NonNullable<Beat['loop']>, LoopRange>();
  /** The beat shown, -1 before the first or off the stage. */
  private at = -1;
  /** Off until a stage that plays loops says so: a page of the PDF never does. */
  private looping = false;
  private fades = new Set<Promise<void>>();
  private crashed: Crashed;

  constructor(root: Element, beats: readonly Beat[], crashed: Crashed = said) {
    this.crashed = crashed;
    const q: Query = (selector) => Array.from(root.querySelectorAll(selector));
    this.timeline = gsap.timeline({ paused: true });
    this.ids = beats.map((beat) => beat.id);
    scenes.set(this.timeline, this);
    beats.forEach((beat, index) => {
      this.building = index;
      this.build(beat.id, this.timeline, () => beat.enter?.(this.timeline, q));
      // Labels are namespaced so a beat called "start" can't collide with GSAP's own words.
      const label = `beat:${index}`;
      this.timeline.addLabel(label);
      this.labels.push(label);
    });
    this.building = -1;
    this.timeline.seek(0, false);
    beats.forEach((beat, index) => this.addLoop(beat, index, q));
  }

  /** Run a beat's `add`, which adds to `timeline`: neither it nor what it adds throws further than here. */
  private build(beat: string, timeline: gsap.core.Timeline, add: () => void) {
    const known = new Set<string>();
    const crashed = (error: unknown) => {
      if (known.has(String(error))) return;
      known.add(String(error));
      this.crashed(beat, error);
    };
    try {
      add();
    } catch (error) {
      crashed(error);
    }
    contain(timeline, crashed);
  }

  addSpan(until: string, span: Span): boolean {
    const last = this.ids.indexOf(until);
    if (this.building < 0 || last <= this.building) return false;
    const first = this.building;
    this.ranges.push({
      first,
      until: last,
      // Only a step forward onto its first beat, heard, starts it.
      inside: (beat, stepped) => {
        if (stepped && beat === first) span.start();
      },
      outside: () => {
        const stop = span.stop(true);
        this.fades.add(stop);
        void stop.finally(() => this.fades.delete(stop));
      },
      kill: () => void span.stop(false),
    });
    return true;
  }

  private addLoop(beat: Beat, index: number, q: Query) {
    if (!beat.loop) return;
    const until = beat.until === undefined ? this.ids.length : this.ids.indexOf(beat.until);
    if (until <= index) {
      console.warn(
        `[tobos] beat "${beat.id}": until names "${beat.until}", which is not a later beat of this scene`,
      );
      return;
    }
    // A later beat that repeats a loop running up to or through it would start a second one,
    // pulling at what the first animates: it runs that one on.
    const running = this.loopsBy.get(beat.loop);
    if (running && index <= running.until) {
      running.until = Math.max(running.until, until);
      return;
    }
    const loop = gsap.timeline({ paused: true, repeat: -1 });
    this.build(beat.id, loop, () => beat.loop!(loop, q));
    // A round that takes no time would repeat for ever within one frame.
    if (loop.duration() === 0) {
      console.warn(`[tobos] beat "${beat.id}": its loop animates nothing, so nothing repeats`);
      loop.kill();
      return;
    }
    const range: LoopRange = {
      loop,
      first: index,
      until,
      inside: () => {
        if (!this.looping) loop.pause(0);
        else if (loop.paused()) loop.restart();
      },
      outside: () => void loop.pause(0),
      kill: () => void loop.kill(),
    };
    this.ranges.push(range);
    this.loopRanges.push(range);
    this.loopsBy.set(beat.loop, range);
  }

  /** Play the loops, or keep each at its start. Sound plays on as it was. */
  loops(on: boolean) {
    if (on === this.looping) return;
    this.looping = on;
    this.move(this.at, false, this.loopRanges);
  }

  /** A promise while a span still fades out: a scene's sound goes with its elements. */
  get fading(): Promise<void> | null {
    return this.fades.size ? Promise.all(this.fades).then(() => undefined) : null;
  }

  get playing(): boolean {
    return this.tween !== null && this.tween.progress() < 1;
  }

  finish() {
    const tween = this.tween;
    this.tween = null;
    if (tween) {
      tween.progress(1);
      tween.kill();
    }
  }

  hold() {
    this.finish();
    this.timeline.seek(0, false);
    this.move(-1, false);
  }

  leave() {
    this.move(-1, false);
  }

  /** After a move to `beat` (-1: none), each range runs while the beat is in it, and stops outside it. */
  private move(beat: number, stepped: boolean, ranges = this.ranges) {
    this.at = beat;
    for (const range of ranges)
      if (beat < range.first || beat >= range.until) range.outside();
      else range.inside(beat, stepped);
  }

  show(beat: number, animate: boolean) {
    const label = this.labels[Math.max(0, Math.min(beat, this.labels.length - 1))]!;
    this.finish();
    this.move(beat, animate);
    if (!animate) {
      this.timeline.seek(label, false);
      return;
    }
    this.play(beat, label);
  }

  private play(beat: number, label: string, from = 0) {
    // Start from the end of the previous beat, so a skipped-over state never shows.
    this.timeline.seek(beat > 0 ? this.labels[beat - 1]! : 0, false);
    const tween = this.timeline.tweenTo(label);
    tween.eventCallback('onComplete', () => {
      if (this.tween === tween) this.tween = null;
    });
    this.tween = tween;
    if (from > 0) tween.time(from, false);
  }

  running(): Running {
    return {
      step: this.playing ? this.tween!.time() : null,
      loops: this.loopRanges.map(({ loop }) => (loop.paused() ? null : loop.totalTime())),
    };
  }

  /**
   * Pick up what another window showing this beat has running, `later` seconds after it said so.
   * A sound playing on doesn't start: only a step forward onto its beat starts one.
   */
  resume(running: Running, later = 0) {
    const beat = this.at;
    if (beat < 0 || beat >= this.labels.length) return;
    this.finish();
    const step = running.step === null ? null : running.step + later;
    if (step !== null && step < this.duration(beat)) this.play(beat, this.labels[beat]!, step);
    running.loops.forEach((time, i) => {
      const loop = this.loopRanges[i]?.loop;
      if (time !== null && loop && !loop.paused()) loop.totalTime(time + later, false);
    });
  }

  /** Put the playhead part-way through the animation into a beat (0..1), for filmstrips. */
  sample(beat: number, progress: number) {
    this.finish();
    const start = beat > 0 ? this.timeline.labels[this.labels[beat - 1]!]! : 0;
    const end = this.timeline.labels[this.labels[beat]!]!;
    this.timeline.seek(start + (end - start) * progress, false);
  }

  /** In seconds. */
  duration(beat: number): number {
    const start = beat > 0 ? this.timeline.labels[this.labels[beat - 1]!]! : 0;
    return this.timeline.labels[this.labels[beat]!]! - start;
  }

  kill() {
    this.finish();
    for (const range of this.ranges) range.kill();
    this.timeline.kill();
  }
}
