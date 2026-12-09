// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Beat } from '../src/index.ts';
import { SceneTimeline } from '../src/timeline.ts';
import {
  mediaKnowTheirLength,
  onSoundRefused,
  playAudio,
  playVideo,
  videoFramesReady,
} from '../src/playback.ts';

/**
 * jsdom can't decode video or sound, so a <video> (or an <audio>) whose media state is ours: it
 * records every seek, play and pause, and moves only when told (`advance`).
 */
function fakeVideo(duration = 2, tag: 'video' | 'audio' = 'video') {
  const video = document.createElement(tag) as HTMLVideoElement;
  video.setAttribute('src', tag === 'video' ? 'clip.webm' : 'sound.m4a');
  const state = {
    time: 0,
    paused: true,
    seeking: false,
    readyState: 4,
    rate: 1,
    refuse: false,
    /** Refuse to play with sound, as a browser does before a click or key press in the window. */
    refuseSound: false,
    /** Video frame callbacks asked for, which is how the viewer has a frame drawn again. */
    repaints: 0,
  };
  const log: string[] = [];
  Object.defineProperties(video, {
    duration: { get: () => (state.readyState >= 1 ? duration : NaN) },
    readyState: { get: () => state.readyState },
    seeking: { get: () => state.seeking },
    ended: { get: () => false },
    paused: { get: () => state.paused },
    playbackRate: {
      get: () => state.rate,
      set: (rate: number) => {
        if (rate !== state.rate) log.push(`speed ×${+rate.toFixed(3)}`);
        state.rate = rate;
      },
    },
    currentTime: {
      get: () => state.time,
      set: (t: number) => {
        state.time = t;
        log.push(`seek ${+t.toFixed(3)}`);
      },
    },
    play: {
      value: () => {
        if (state.refuse || (state.refuseSound && !video.muted)) {
          log.push('play refused');
          return Promise.reject(new DOMException('no', 'NotAllowedError'));
        }
        state.paused = false;
        log.push(
          `play at ${+state.time.toFixed(3)} ×${video.playbackRate}${video.muted ? '' : ' aloud'}`,
        );
        return Promise.resolve();
      },
    },
    pause: {
      value: () => {
        state.paused = true;
        log.push('pause');
      },
    },
    requestVideoFrameCallback: { value: () => ++state.repaints },
    cancelVideoFrameCallback: { value: () => {} },
  });
  return {
    video,
    state,
    log,
    /** What happened since last asked. */
    take: () => log.splice(0),
    /** Let the video play on by `seconds`, as a browser would. */
    advance: (seconds: number) => {
      if (!state.paused) state.time += seconds * video.playbackRate;
    },
  };
}

/**
 * The play() calls in a log. GSAP renders a step's start before its first frame, so a step may
 * start the video there, or seek to the first frame and start it there: both are right.
 */
const plays = (log: string[]) => log.filter((line) => line.startsWith('play'));

/** The forward step that's playing, put at `progress`: a stand-in for GSAP's ticker. */
function playTo(scene: SceneTimeline, progress: number) {
  (scene as unknown as { tween: gsap.core.Tween }).tween.progress(progress);
}

let root: HTMLElement;
let fake: ReturnType<typeof fakeVideo>;

beforeEach(() => {
  root = document.createElement('div');
  fake = fakeVideo(2);
  root.append(fake.video);
  document.body.append(root);
});
afterEach(() => root.remove());

// A two-second video in two halves, after a beat that only shows it.
const beats: Beat[] = [
  { id: 'start' },
  { id: 'half', enter: (tl, q) => playVideo(tl, q('video'), { to: 1 }) },
  { id: 'rest', enter: (tl, q) => playVideo(tl, q('video'), { from: 1 }) },
];

describe('playVideo', () => {
  it('lands on the frame for any position at once, paused, and never plays', () => {
    const scene = new SceneTimeline(root, beats);
    for (const [beat, time] of [
      [2, 2],
      [0, 0],
      [1, 1],
      [2, 2],
      [1, 1],
    ] as const) {
      scene.show(beat, false);
      expect(fake.state.time, `beat ${beat}`).toBe(time);
      expect(fake.state.paused).toBe(true);
    }
    expect(fake.log.filter((l) => l.startsWith('play'))).toEqual([]);
  });

  it('plays a step forward with the video playing itself, from the right frame', () => {
    const scene = new SceneTimeline(root, beats);
    scene.show(0, false);
    fake.take();
    scene.show(1, true);
    playTo(scene, 0.1);
    expect(plays(fake.take())).toEqual(['play at 0 ×1']);
    // While it keeps up, nothing more happens: no seeking every frame.
    for (const progress of [0.2, 0.3, 0.4, 0.5]) {
      fake.advance(0.1);
      playTo(scene, progress);
    }
    expect(fake.take()).toEqual([]);
    // Fallen behind (a late start, a stall): it plays faster until it is back, never sought.
    playTo(scene, 0.9);
    expect(fake.take()).toEqual(['speed ×1.1']);
    fake.advance(0.45);
    playTo(scene, 0.91);
    expect(fake.take()).toEqual(['speed ×1']);
    // The end of the beat: paused on the clip's last frame.
    playTo(scene, 1);
    expect(fake.take()).toEqual(['pause', 'seek 1']);
    expect(scene.playing).toBe(false);
  });

  it('puts a clip far behind back by a seek, but not again while it catches up from it', () => {
    // A seek in Safari takes a quarter second and more, the timeline moving on meanwhile: a clip
    // sought each time it was behind came out of every seek behind again, four times a second.
    const long = fakeVideo(10);
    root.replaceChildren(long.video);
    const scene = new SceneTimeline(root, [
      { id: 'start' },
      { id: 'all', enter: (tl, q) => playVideo(tl, q('video')) },
    ]);
    let now = 10_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    scene.show(0, false);
    scene.show(1, true);
    // Started within 30 ms of its time: played from where it stands, not sought.
    playTo(scene, 0.002);
    expect(long.take()).toEqual(['play at 0 ×1']);
    // Stood still 1.2 s (a stall): far behind, sought.
    now += 1200;
    playTo(scene, 0.12);
    expect(long.take()).toEqual(['seek 1.2']);
    // The seek took 0.3 s, the clip still meanwhile: it catches up by its speed.
    now += 300;
    playTo(scene, 0.15);
    expect(long.take()).toEqual(['speed ×1.1']);
    // Stood still again, far behind, within 3 s of the seek: not sought again yet.
    now += 1100;
    playTo(scene, 0.26);
    expect(long.take()).toEqual([]);
    // Three seconds after the seek landed, sought once more, at its own speed.
    now += 2000;
    playTo(scene, 0.36);
    expect(long.take()).toEqual(['speed ×1', 'seek 3.6']);
    // A seek that takes longer than that (a slow link) isn't followed by another as it lands.
    long.state.seeking = true;
    now += 3500;
    playTo(scene, 0.71);
    long.state.seeking = false;
    playTo(scene, 0.72);
    expect(long.take()).toEqual([]);
    clock.mockRestore();
  });

  it('seeks frame by frame where the browser refuses to play', async () => {
    fake.state.refuse = true;
    const scene = new SceneTimeline(root, beats);
    scene.show(0, false);
    scene.show(1, true);
    playTo(scene, 0.05);
    expect(plays(fake.take()).length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r));
    playTo(scene, 0.1);
    playTo(scene, 0.2);
    playTo(scene, 0.3);
    // (GSAP's own ticker may have moved it on meanwhile, by seeking too.)
    const log = fake.take();
    expect(log.filter((line) => !line.startsWith('seek'))).toEqual([]);
    expect(log.slice(-3)).toEqual(['seek 0.1', 'seek 0.2', 'seek 0.3']);
  });

  it('drives several videos side by side', () => {
    const other = fakeVideo(1);
    root.append(other.video);
    const scene = new SceneTimeline(root, [
      { id: 'both', enter: (tl, q) => playVideo(tl, q('video')) },
    ]);
    expect(scene.duration(0)).toBe(2);
    scene.show(0, false);
    expect([fake.state.time, other.state.time]).toEqual([2, 1]);
  });
});

describe('playAudio', () => {
  let sound: ReturnType<typeof fakeVideo>;
  beforeEach(() => {
    sound = fakeVideo(2, 'audio');
    root.replaceChildren(sound.video);
  });

  // A two-second sound in two halves, after a beat that is quiet.
  const sounds: Beat[] = [
    { id: 'quiet' },
    { id: 'listen', enter: (tl, q) => playAudio(tl, q('audio'), { to: 1 }) },
    { id: 'more', enter: (tl, q) => playAudio(tl, q('audio'), { from: 1 }) },
  ];
  const tick = () => new Promise((r) => setTimeout(r));

  it('plays a step forward aloud, by itself, and a click stops it', () => {
    const scene = new SceneTimeline(root, sounds);
    scene.show(0, false);
    sound.take();
    scene.show(1, true);
    playTo(scene, 0.1);
    expect(plays(sound.take())).toEqual(['play at 0 ×1 aloud']);
    for (const progress of [0.2, 0.3, 0.4]) {
      sound.advance(0.1);
      playTo(scene, progress);
    }
    expect(sound.take()).toEqual([]);
    // Nothing shows where a sound is: it stops where it is, and the next clip seeks.
    scene.finish();
    expect(sound.take()).toEqual(['pause']);
    scene.show(2, true);
    playTo(scene, 0.2);
    expect(plays(sound.take())).toEqual([expect.stringMatching(/^play at 1(\.2)? ×1 aloud$/)]);
  });

  it('waits for a click where the browser refuses it sound, and says so', async () => {
    sound.state.refuseSound = true;
    let refusals = 0;
    const stop = onSoundRefused(() => refusals++);
    const scene = new SceneTimeline(root, sounds);
    scene.show(0, false);
    scene.show(1, true);
    playTo(scene, 0.1);
    await tick();
    expect(refusals).toBe(1);
    sound.take();
    // Not asked again every frame.
    playTo(scene, 0.2);
    playTo(scene, 0.3);
    expect(sound.take()).toEqual([]);
    // A click lets it: it starts at once, and the timeline brings it where it should be.
    sound.state.refuseSound = false;
    window.dispatchEvent(new Event('pointerdown'));
    expect(plays(sound.take())).toEqual([expect.stringMatching(/aloud$/)]);
    playTo(scene, 0.8);
    expect(sound.take()).toEqual(['speed ×1.1']);
    stop();
  });
});

describe('playAudio until a later beat', () => {
  let sound: ReturnType<typeof fakeVideo>;
  beforeEach(() => {
    sound = fakeVideo(10, 'audio');
    root.replaceChildren(sound.video);
  });

  // Music from `music` up to `outro`, over two beats of their own.
  const ranged = (fade = 0): Beat[] => [
    { id: 'quiet' },
    { id: 'music', enter: (tl, q) => playAudio(tl, q('audio'), { until: 'outro', fade }) },
    { id: 'first' },
    { id: 'second' },
    { id: 'outro' },
  ];

  it("doesn't make its beat wait for it", () => {
    expect(new SceneTimeline(root, ranged()).duration(1)).toBe(0);
  });

  it('plays on through the beats of its range, whichever way they are moved through', () => {
    const scene = new SceneTimeline(root, ranged());
    scene.show(0, false);
    sound.take();
    scene.show(1, true);
    expect(plays(sound.take())).toEqual(['play at 0 ×1 aloud']);
    sound.advance(1);
    scene.show(2, true);
    scene.finish();
    scene.show(3, true);
    scene.show(2, false);
    scene.show(1, false);
    scene.show(2, true);
    expect(sound.take()).toEqual([]);
    expect(sound.state.paused).toBe(false);
    // The beat it plays until stops it.
    scene.show(3, true);
    scene.show(4, true);
    expect(sound.take()).toEqual(['pause']);
  });

  it('fades out when its scene leaves the stage, and stops at once when it is unmounted', () => {
    const scene = new SceneTimeline(root, ranged(1));
    scene.show(0, false);
    scene.show(1, true);
    scene.leave();
    expect(scene.fading).not.toBe(null);
    expect(sound.state.paused).toBe(false);
    scene.kill();
    expect(sound.state.paused).toBe(true);
    expect(sound.video.volume).toBe(1);
  });
});

describe('playVideo with sound', () => {
  const talking: Beat[] = [
    { id: 'start' },
    { id: 'talk', enter: (tl, q) => playVideo(tl, q('video'), { sound: true }) },
  ];

  it('is heard on a step forward', () => {
    const scene = new SceneTimeline(root, talking);
    expect(fake.video.muted).toBe(false);
    scene.show(0, false);
    fake.take();
    scene.show(1, true);
    playTo(scene, 0.1);
    expect(plays(fake.take())).toEqual(['play at 0 ×1 aloud']);
  });
});

describe('the frame a paused video lands on', () => {
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  };

  it('is handed to the screen again once its seek is done, and the time stays', async () => {
    // Chromium drops a paused video's new frame while the one before is still unacknowledged:
    // the first frame after loading, then a seek's 10–20 ms later, left the first on screen.
    const scene = new SceneTimeline(root, beats);
    fake.state.seeking = true;
    scene.show(2, false);
    let drawn = false;
    const waiting = videoFramesReady(root).then(() => (drawn = true));
    await frames(3);
    expect(fake.state.repaints, 'not while it seeks').toBe(0);
    fake.state.seeking = false;
    fake.video.dispatchEvent(new Event('seeked'));
    await waiting;
    expect(fake.state.repaints).toBe(1);
    expect(drawn).toBe(true);
    expect(fake.state).toMatchObject({ time: 2, paused: true });
  });
});

describe('waiting for video', () => {
  it("doesn't wait for a video that won't load, nor past the timeout", async () => {
    fake.state.readyState = 0;
    const none = document.createElement('video');
    root.append(none);
    const started = Date.now();
    await mediaKnowTheirLength(root, 50);
    expect(Date.now() - started).toBeLessThan(500);
    fake.video.removeAttribute('src');
    await mediaKnowTheirLength(root);
  });
});
