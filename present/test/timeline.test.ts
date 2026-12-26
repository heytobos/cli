// @vitest-environment jsdom
import { gsap } from 'gsap';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Beat } from '../src/index.ts';
import { addSpan, SceneTimeline } from '../src/timeline.ts';

let root: HTMLElement;

const markup = '<p class="a">a</p><p class="b">b</p><p class="c">c</p>';

beforeEach(() => {
  root = document.createElement('div');
  root.innerHTML = markup;
  document.body.append(root);
});
afterEach(() => root.remove());

const beats: Beat[] = [
  { id: 'a', enter: (tl, q) => tl.from(q('.a'), { opacity: 0, duration: 0.5 }) },
  { id: 'still' },
  { id: 'b', enter: (tl, q) => tl.from(q('.b'), { opacity: 0, duration: 0.5 }) },
  { id: 'c', enter: (tl, q) => tl.from(q('.c'), { opacity: 0, duration: 0.5 }) },
];

const opacity = (cls: string, within = root) =>
  Number(gsap.getProperty(within.querySelector(cls)!, 'opacity'));
const snapshot = (within = root) => ['.a', '.b', '.c'].map((cls) => opacity(cls, within));

describe('a scene timeline', () => {
  it('starts before the first beat, everything hidden that a beat reveals', () => {
    new SceneTimeline(root, beats);
    expect(snapshot()).toEqual([0, 0, 0]);
  });

  it('plays a step forward from the previous end state', () => {
    const tl = new SceneTimeline(root, beats);
    tl.show(1, false);
    tl.show(2, true);
    expect(tl.playing).toBe(true);
    expect(opacity('.b')).toBeLessThan(1);
    tl.finish();
    expect(snapshot()).toEqual([1, 1, 0]);
  });

  it('finishes a playing beat when the next one starts', () => {
    const tl = new SceneTimeline(root, beats);
    tl.show(2, true);
    tl.show(3, true);
    expect(opacity('.b')).toBe(1);
    tl.finish();
    expect(snapshot()).toEqual([1, 1, 1]);
  });

  it('samples part-way through a beat', () => {
    const tl = new SceneTimeline(root, beats);
    tl.sample(2, 0.5);
    expect(opacity('.a')).toBe(1);
    expect(opacity('.b')).toBeGreaterThan(0);
    expect(opacity('.b')).toBeLessThan(1);
    expect(tl.duration(1)).toBe(0);
    expect(tl.duration(2)).toBe(0.5);
  });

  it('after any sequence of moves, equals a fresh load at that beat', () => {
    // The engine's central invariant.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const tl = new SceneTimeline(root, beats);
    let at = 0;
    for (let i = 0; i < 200; i++) {
      const forward = random() < 0.6;
      const target = forward ? Math.min(at + 1, 3) : Math.floor(random() * 4);
      tl.show(target, forward && target === at + 1);
      at = target;
      // Most moves interrupt the step before, still playing.
      if (random() < 0.7) continue;
      tl.finish();
      const fresh = document.createElement('div');
      fresh.innerHTML = markup;
      document.body.append(fresh);
      const other = new SceneTimeline(fresh, beats);
      other.show(at, false);
      expect(snapshot()).toEqual(snapshot(fresh));
      other.kill();
      fresh.remove();
    }
  });
});

describe("a beat's loop", () => {
  /** Move GSAP's clock on, as its ticker would. */
  const elapse = (seconds: number) => gsap.updateRoot(gsap.globalTimeline.rawTime() + seconds);
  const x = () => Number(gsap.getProperty(root.querySelector('.c')!, 'x'));
  const spin = (until?: string): Beat[] => [
    { id: 'a' },
    {
      id: 'spin',
      enter: (tl, q) => tl.from(q('.b'), { opacity: 0, duration: 0.5 }),
      loop: (tl, q) => tl.to(q('.c'), { x: 100, duration: 4, ease: 'none' }),
      ...(until === undefined ? {} : { until }),
    },
    { id: 'c' },
    { id: 'd' },
  ];

  it('repeats through its range, from its start on each arrival, whichever way', () => {
    const tl = new SceneTimeline(root, spin('d'));
    tl.loops(true);
    tl.show(0, false);
    elapse(1);
    expect(x()).toBe(0);
    tl.show(1, true);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    elapse(4);
    expect(x()).toBeCloseTo(25);
    // On through the next beat, without starting again.
    tl.show(2, true);
    elapse(1);
    expect(x()).toBeCloseTo(50);
    // The beat it stops at puts it back at its start.
    tl.show(3, true);
    expect(x()).toBe(0);
    elapse(1);
    expect(x()).toBe(0);
    // A jump back into the range plays it from its start.
    tl.show(2, false);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    tl.kill();
  });

  it('runs on, not from its start, where a later beat in its range repeats it', () => {
    // Each beat names the same loop, as a deck that means "it keeps going here too" writes it.
    const loop: Beat['loop'] = (tl, q) => tl.to(q('.c'), { x: 100, duration: 4, ease: 'none' });
    const tl = new SceneTimeline(root, [
      { id: 'a' },
      { id: 'spin', loop, until: 'c' },
      { id: 'c', loop, until: 'd' },
      { id: 'd' },
    ]);
    tl.loops(true);
    tl.show(1, true);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    tl.show(2, true);
    elapse(1);
    expect(x()).toBeCloseTo(50);
    // Back within the range it ran through, without starting again.
    tl.show(1, true);
    elapse(1);
    expect(x()).toBeCloseTo(75);
    // The later beat's `until` is where it stops.
    tl.show(3, true);
    expect(x()).toBe(0);
    // Arriving at the later beat starts it, as an arrival anywhere in the range does.
    tl.show(2, false);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    tl.kill();
  });

  it("repeats to the scene's end by default, and stops when the scene leaves or waits", () => {
    const tl = new SceneTimeline(root, spin());
    tl.loops(true);
    tl.show(3, false);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    tl.leave();
    expect(x()).toBe(0);
    tl.show(1, false);
    elapse(2);
    expect(x()).toBeCloseTo(50);
    tl.hold();
    expect(x()).toBe(0);
    tl.kill();
  });

  it('stays at its start until a stage plays it, and starts once animations are on', () => {
    // A page of the PDF is a timeline no stage plays.
    const tl = new SceneTimeline(root, spin());
    tl.show(1, false);
    elapse(1);
    expect(x()).toBe(0);
    tl.loops(true);
    elapse(1);
    expect(x()).toBeCloseTo(25);
    tl.loops(false);
    expect(x()).toBe(0);
    tl.kill();
  });

  it('starts and stops alone: a sound playing on through beats is left as it was', () => {
    const span = { start: vi.fn(), stop: vi.fn(() => Promise.resolve()) };
    const tl = new SceneTimeline(root, [
      { id: 'a', enter: (timeline) => addSpan(timeline, 'c', span) },
      ...spin().slice(1),
    ]);
    tl.loops(true);
    tl.show(0, true);
    tl.show(1, true);
    expect(span.start).toHaveBeenCalledOnce();
    // Past its range, where a sound of a later beat may be playing on the same element.
    tl.show(2, true);
    expect(span.stop).toHaveBeenCalled();
    span.stop.mockClear();
    tl.loops(false);
    tl.loops(true);
    expect(span.stop).not.toHaveBeenCalled();
    tl.kill();
  });

  describe('picked up in another window', () => {
    let other: HTMLElement;
    beforeEach(() => {
      other = document.createElement('div');
      other.innerHTML = markup;
      document.body.append(other);
    });
    afterEach(() => other.remove());
    const xIn = (within: HTMLElement) => Number(gsap.getProperty(within.querySelector('.c')!, 'x'));

    it('runs on from as far in as the other has it, a reload not starting it over', () => {
      const room = new SceneTimeline(root, spin());
      room.loops(true);
      room.show(1, true);
      elapse(1.5);
      // Reloaded: on the beat, its loop from its start, until it hears what the other has running.
      const reloaded = new SceneTimeline(other, spin());
      reloaded.loops(true);
      reloaded.show(1, false);
      expect(xIn(other)).toBe(0);
      reloaded.resume(room.running());
      expect(xIn(other)).toBeCloseTo(xIn(root));
      elapse(1);
      expect(xIn(other)).toBeCloseTo(xIn(root));
      // Said a moment ago: that much further on.
      reloaded.resume(room.running(), 0.5);
      expect(xIn(other)).toBeCloseTo(xIn(root) + 12.5);
      room.kill();
      reloaded.kill();
    });

    it('plays on a step forward still playing there, and lands where it has finished', () => {
      const room = new SceneTimeline(root, spin());
      room.show(1, true);
      elapse(0.2);
      expect(room.running().step).toBeCloseTo(0.2);
      const reloaded = new SceneTimeline(other, spin());
      reloaded.show(1, false);
      expect(opacity('.b', other)).toBe(1);
      reloaded.resume(room.running());
      expect(reloaded.playing).toBe(true);
      expect(opacity('.b', other)).toBeCloseTo(opacity('.b'));
      elapse(0.4);
      expect(reloaded.playing).toBe(false);
      expect(opacity('.b', other)).toBe(1);
      // Asked to pick up from past the step's end, or from no step playing, it lands.
      reloaded.show(1, true);
      reloaded.resume({ step: 0.6, loops: [] });
      expect(reloaded.playing).toBe(false);
      reloaded.show(1, true);
      reloaded.resume({ step: null, loops: [] });
      expect(reloaded.playing).toBe(false);
      expect(opacity('.b', other)).toBe(1);
      room.kill();
      reloaded.kill();
    });

    it('keeps a loop at its start where loops wait here, and says none runs where they wait there', () => {
      const room = new SceneTimeline(root, spin());
      room.show(1, false);
      expect(room.running().loops).toEqual([null]);
      const reloaded = new SceneTimeline(other, spin());
      reloaded.show(1, false);
      reloaded.resume({ step: null, loops: [2] });
      expect(xIn(other)).toBe(0);
      room.kill();
      reloaded.kill();
    });
  });

  it("leaves the beats' timing as it was", () => {
    const tl = new SceneTimeline(root, spin());
    expect(tl.duration(1)).toBe(0.5);
    expect(tl.timeline.duration()).toBe(0.5);
    tl.kill();
  });

  it('warns of an until that names no later beat, or a loop that takes no time', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const tl = new SceneTimeline(root, [...spin('a'), { id: 'empty', loop: () => undefined }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('until names "a"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('its loop animates nothing'));
    tl.show(1, false);
    elapse(1);
    expect(x()).toBe(0);
    tl.kill();
    warn.mockRestore();
  });
});

describe('an animation that crashes', () => {
  const elapse = (seconds: number) => gsap.updateRoot(gsap.globalTimeline.rawTime() + seconds);
  const x = (cls: string) => Number(gsap.getProperty(root.querySelector(cls)!, 'x'));
  // An arc that ends where it starts is no path, and GSAP throws on it, at each frame.
  const round = { motionPath: { path: 'M9 9A5 5 0 1 1 9 9' }, duration: 2 };
  const crash = () => {
    throw new Error('crash');
  };
  gsap.registerPlugin(MotionPathPlugin);

  it('is switched off alone, and said once: its loop, the steps and leaving go on', () => {
    const crashed = vi.fn();
    const tl = new SceneTimeline(
      root,
      [
        { id: 'a', enter: (tl, q) => tl.from(q('.a'), { opacity: 0, duration: 0.5 }) },
        {
          id: 'b',
          enter: (tl, q) => tl.from(q('.b'), { opacity: 0, duration: 0.5 }),
          loop: (tl, q) =>
            tl.to(q('.a'), round).to(q('.b'), { x: 100, duration: 4, ease: 'none' }, 0),
        },
        { id: 'c', enter: (tl, q) => tl.from(q('.c'), { opacity: 0, duration: 0.5 }) },
      ],
      crashed,
    );
    tl.loops(true);
    tl.show(0, false);
    expect(crashed).not.toHaveBeenCalled();
    tl.show(1, true);
    elapse(1);
    elapse(1);
    expect(crashed).toHaveBeenCalledTimes(1);
    expect(crashed).toHaveBeenCalledWith('b', expect.any(TypeError));
    expect(snapshot()).toEqual([1, 1, 0]);
    expect(x('.b')).toBeCloseTo(50);
    tl.show(2, true);
    tl.finish();
    expect(snapshot()).toEqual([1, 1, 1]);
    tl.leave();
    expect(x('.b')).toBe(0);
    tl.kill();
  });

  it('in a step, leaves the rest of the step and those after it', () => {
    const crashed = vi.fn();
    const tl = new SceneTimeline(
      root,
      [
        {
          id: 'a',
          enter: (tl, q) => tl.to(q('.c'), round).from(q('.a'), { opacity: 0, duration: 0.5 }, 0),
        },
        { id: 'b', enter: (tl, q) => tl.call(crash).from(q('.b'), { opacity: 0, duration: 0.5 }) },
      ],
      crashed,
    );
    tl.show(0, false);
    expect(opacity('.a')).toBe(1);
    tl.show(1, true);
    tl.finish();
    expect(opacity('.b')).toBe(1);
    expect(crashed.mock.calls.map(([beat]) => beat)).toEqual(['a', 'b']);
    tl.kill();
  });

  it('one of a staggered set is off alone', () => {
    const crashed = vi.fn();
    const tl = new SceneTimeline(
      root,
      [
        {
          id: 'a',
          enter: (tl, q) =>
            tl.to(q('p'), { x: (i: number) => (i === 1 ? crash() : 100), stagger: 0.1 }),
        },
      ],
      crashed,
    );
    tl.show(0, false);
    expect([x('.a'), x('.b'), x('.c')]).toEqual([100, 0, 100]);
    expect(crashed).toHaveBeenCalledTimes(1);
    tl.kill();
  });

  it('leaves nothing behind that crashes later: steps back land as they would', () => {
    const crashed = vi.fn();
    const tl = new SceneTimeline(
      root,
      [
        {
          id: 'a',
          enter: (tl, q) =>
            tl.fromTo(q('.c'), { x: crash }, { x: 9, duration: 0.5, immediateRender: false }),
        },
        { id: 'b', enter: (tl, q) => tl.to(q('.a'), { x: 100, duration: 0.5 }) },
        { id: 'c', enter: (tl, q) => tl.to(q('.b'), { x: 100, duration: 0.5 }) },
      ],
      crashed,
    );
    for (const beat of [0, 1, 2]) tl.show(beat, false);
    expect([x('.a'), x('.b')]).toEqual([100, 100]);
    tl.show(0, false);
    expect([x('.a'), x('.b')]).toEqual([0, 0]);
    expect(crashed).toHaveBeenCalledTimes(1);
    tl.kill();
  });

  it("in a timeline's own callback, leaves what the timeline holds", () => {
    const crashed = vi.fn();
    const nested = (vars: gsap.TimelineVars, target: Element[]) =>
      gsap.timeline(vars).to(target, { x: 100, duration: 1, ease: 'none' });
    const tl = new SceneTimeline(
      root,
      [
        { id: 'a', enter: (tl, q) => tl.add(nested({ onStart: crash }, q('.a'))) },
        {
          id: 'b',
          loop: (tl, q) => tl.add(nested({ repeat: 1, onRepeat: crash }, q('.b'))),
        },
      ],
      crashed,
    );
    tl.loops(true);
    tl.show(0, true);
    elapse(0.5);
    expect(x('.a')).toBeCloseTo(50);
    tl.show(1, false);
    expect(x('.a')).toBe(100);
    elapse(0.5);
    elapse(0.75);
    expect(x('.b')).toBeCloseTo(25);
    elapse(0.25);
    expect(x('.b')).toBeCloseTo(50);
    expect(crashed.mock.calls.map(([beat]) => beat)).toEqual(['a', 'b']);
    tl.kill();
  });

  it('as it is made, keeps the other beats, and is said in the console', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tl = new SceneTimeline(root, [
      { id: 'a', enter: crash },
      { id: 'b', enter: (tl, q) => tl.from(q('.b'), { opacity: 0, duration: 0.5 }), loop: crash },
    ]);
    tl.loops(true);
    tl.show(1, false);
    expect(opacity('.b')).toBe(1);
    expect(error).toHaveBeenCalledTimes(2);
    expect(error.mock.calls[0]![0]).toContain('beat "a"');
    error.mockRestore();
    tl.kill();
  });
});
