import { gsap } from 'gsap';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { DECK_CONTEXT, type Beat, type DeckContext, type SceneProps } from './index.ts';
import type { Cue } from './position.ts';
import { SceneTimeline, type Running } from './timeline.ts';
import { mediaKnowTheirLength } from './playback.ts';

export interface SceneModule {
  default: Component<SceneProps>;
  beats: readonly Beat[];
  preload?: () => Promise<unknown>;
}

export interface StageOptions {
  /** The same key, the same slide: a push that keeps it keeps it mounted wherever the outline moves it. */
  key: (index: number) => string;
  known: (key: string) => boolean;
  load: (index: number) => Promise<SceneModule>;
  /** The scene a step forward from scene `index` goes to: undefined after the last. */
  after: (index: number) => number | undefined;
  /** The deck context for scene `index`, which a scene reads from then on, wherever it moves. */
  context: (index: number) => DeckContext;
  mountAhead?: boolean;
  /** Never play animations: every cue lands on its end state, and loops stay at their start. */
  still?: boolean;
  /**
   * A scene off the screen fetches no more of its videos and sounds than their length, which its
   * clips need: their whole file comes once it is on. For a stage nobody presents from, where a
   * video mounted ahead would otherwise come whole whether or not the person steps to it.
   */
  hold?: boolean;
  /**
   * Whether this page's downloads come slower than a clip plays: then, once the person has stayed
   * on a slide DWELL_MS, the scene after it fetches its videos and sounds whole, so a clip they
   * step to plays through, as it did before the stage held them.
   */
  slow?: () => boolean;
}

/** How long the person stays on a slide before a slow connection fetches the next one's clips. */
const DWELL_MS = 1000;

interface Layer {
  key: string;
  element: HTMLElement;
  instance: Record<string, unknown>;
  timeline: SceneTimeline;
  props: SceneProps;
  module: SceneModule;
  /** Its videos and sounds held at their length while it is off the screen, each to fetch whole. */
  held: Set<HTMLMediaElement>;
  /** Its pictures stopped on their way as the stage was asked for another scene (stopPictures). */
  stopped: Stopped;
}

/** Pictures stopped on their way, with the addresses to put back should their scene show again. */
type Stopped = Map<HTMLImageElement, { src: string | null; srcset: string | null }>;

/** Stop `root`'s pictures still on their way: a picture taken out of the page goes on downloading. */
function stopPictures(root: HTMLElement, stopped: Stopped) {
  for (const img of root.querySelectorAll('img')) {
    if (img.complete || stopped.has(img)) continue;
    stopped.set(img, { src: img.getAttribute('src'), srcset: img.getAttribute('srcset') });
    img.removeAttribute('srcset');
    img.removeAttribute('src');
  }
}

/** Fetch them again: each address as it was, unless the scene has given the picture another since. */
function restartPictures(stopped: Stopped) {
  for (const [img, { src, srcset }] of stopped) {
    if (srcset !== null && !img.hasAttribute('srcset')) img.setAttribute('srcset', srcset);
    if (src !== null && !img.hasAttribute('src')) img.setAttribute('src', src);
  }
  stopped.clear();
}

/**
 * Hold `root`'s videos and sounds that would fetch their whole file at their length while it is
 * off the screen (StageOptions.hold), keeping them in `held` for releaseMedia to let go.
 */
function holdMedia(root: HTMLElement, held: Set<HTMLMediaElement>) {
  for (const media of root.querySelectorAll<HTMLMediaElement>('video, audio')) {
    if (media.preload !== 'auto') continue;
    held.add(media);
    media.preload = 'metadata';
  }
}

function releaseMedia(held: Set<HTMLMediaElement>) {
  for (const media of held) media.preload = 'auto';
  held.clear();
}

/**
 * What a scene leaving the stage for good still fetches stops: a video, a sound or a picture taken
 * out of the page goes on downloading until the browser lets go of it, which can be the whole file.
 */
function stopFetching(root: HTMLElement) {
  for (const media of root.querySelectorAll<HTMLMediaElement>('video, audio')) {
    media.pause();
    media.removeAttribute('src');
    for (const source of media.querySelectorAll('source')) source.remove();
    media.load();
  }
  stopPictures(root, new Map());
}

// Safari has no requestIdleCallback.
let realTime = false;

/**
 * GSAP's clock follows real time in this window from now on: a window the browser stopped drawing
 * catches up when it draws again, so the audience's window and the presenter's stay side by side.
 */
export function followRealTime() {
  realTime = true;
  gsap.ticker.lagSmoothing(0);
}

/**
 * Bring GSAP's clock to now, where it follows real time. In a window the browser stopped drawing
 * the clock stands at the last frame: an animation started then would jump on by all that time.
 */
const catchUp = () => {
  if (realTime) gsap.ticker.tick();
};

const idle = (fn: () => void) =>
  typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback(fn, { timeout: 2000 })
    : window.setTimeout(fn, 50);

/** The scenes on one 1920×1080 stage, each by its key. What is on screen depends only on the last cue. */
export class Stage {
  private layers = new Map<string, Layer>();
  private pending = new Map<string, Promise<Layer | undefined>>();
  /** Each scene's code by its key, fetched once: a scene's layer comes and goes, its code stays. */
  private modules = new Map<string, Promise<SceneModule | undefined>>();
  /**
   * Scenes mounted, waiting for their videos' and sounds' length, by their element: their key, and
   * their pictures stopped meanwhile, which their layer puts back should it show.
   */
  private mounting = new Map<
    HTMLElement,
    { instance: Record<string, unknown>; key: string; stopped: Stopped }
  >();
  private current: Layer | null = null;
  private at = -1;
  /** The scene the last cue asked for, on stage or on its way. */
  private asked = -1;
  private seq = 0;
  /** The last cue's seq, once it is on screen. */
  private done = 0;
  private aheadTimer = 0;
  private aheadHeld = false;
  private aheadPending: { seq: number; wait: number } | null = null;
  private dwellTimer = 0;
  /** The cue the person has stayed on DWELL_MS. */
  private dwelt = 0;
  private destroyed = false;
  /** The last cue's show, which resolves once it is on screen or overtaken. */
  private lastShow: Promise<unknown> = Promise.resolve();

  readonly host: HTMLElement;
  private options: StageOptions;

  constructor(host: HTMLElement, options: StageOptions) {
    this.host = host;
    this.options = options;
  }

  get shown(): { index: number; timeline: SceneTimeline; element: HTMLElement } | null {
    return this.current && { ...this.current, index: this.at };
  }

  /** Once the cue is on screen, a later one asked for instead, or its scene failed to load. */
  show(cue: Cue): Promise<'shown' | 'overtaken' | 'failed'> {
    const shown = this.place(cue);
    this.lastShow = shown;
    return shown;
  }

  private async place(cue: Cue): Promise<'shown' | 'overtaken' | 'failed'> {
    const seq = ++this.seq;
    window.clearTimeout(this.aheadTimer);
    window.clearTimeout(this.dwellTimer);
    this.asked = cue.scene;
    // What the scenes this cue leaves still fetch would hold up the one it asks for, on a weak
    // connection for seconds: their pictures stop at once, not once it is drawn; those of the
    // slide on stage once a ghost covers it (cover). Overtaken while its code comes, a scene
    // isn't mounted at all.
    this.leave();
    const layer = await this.layer(cue.scene, () => seq === this.seq);
    if (seq !== this.seq || this.destroyed) return 'overtaken';
    // It failed to load: the slide asked from stays, its pictures coming again, under the word the
    // player puts over it.
    if (!layer) {
      if (this.current) restartPictures(this.current.stopped);
      return 'failed';
    }
    restartPictures(layer.stopped);

    const entering = this.current !== layer;
    if (entering) {
      this.current?.timeline.finish();
      this.current?.timeline.leave();
      for (const other of this.layers.values()) if (other !== layer) this.hide(other);
      this.reveal(layer);
      this.current = layer;
    }
    this.at = cue.scene;
    layer.element.dataset.scene = String(cue.scene);
    this.done = seq;
    layer.props.beat = layer.module.beats[cue.beat]?.id ?? '';
    layer.props.index = cue.beat;
    flushSync();

    const animate = cue.animate && !this.options.still;
    catchUp();
    if (animate && entering && cue.beat === 0) layer.timeline.hold();
    layer.timeline.show(cue.beat, animate);

    this.around(
      seq,
      animate ? Math.min(1500, layer.timeline.duration(cue.beat) * 1000 + 100) : 100,
    );
    return 'shown';
  }

  get busy(): boolean {
    return this.done !== this.seq;
  }

  /** The current scene, kept by a push, is at `scene` in the deck now. What it shows stays as it is. */
  moved(scene: number) {
    this.at = scene;
    this.asked = scene;
    if (this.current) this.current.element.dataset.scene = String(scene);
    window.clearTimeout(this.aheadTimer);
    this.around(this.seq, 100);
  }

  /** Hold mountAhead until the initial slide settles, so the next slide's fonts/media don't delay unveiling it. */
  holdAhead() {
    this.aheadHeld = true;
  }

  /** Resume mountAhead once the initial slide has settled without restarting the dwell timer. */
  releaseAhead() {
    if (!this.aheadHeld) return;
    this.aheadHeld = false;
    const pending = this.aheadPending;
    this.aheadPending = null;
    if (
      pending &&
      pending.seq === this.seq &&
      !this.destroyed &&
      this.options.mountAhead !== false &&
      this.options.after(this.at) !== undefined
    ) {
      window.clearTimeout(this.aheadTimer);
      this.aheadTimer = window.setTimeout(() => idle(() => this.ahead(pending.seq)), pending.wait);
    }
  }

  private around(seq: number, wait: number) {
    this.prune(this.at);
    const after = this.options.after(this.at);
    if (this.options.mountAhead !== false && after !== undefined) {
      if (this.aheadHeld) {
        this.aheadPending = { seq, wait };
      } else {
        this.aheadTimer = window.setTimeout(() => idle(() => this.ahead(seq)), wait);
      }
    }
    window.clearTimeout(this.dwellTimer);
    if (this.options.hold && this.options.slow)
      this.dwellTimer = window.setTimeout(() => {
        this.dwelt = seq;
        this.fetchAhead(seq);
      }, DWELL_MS);
  }

  /** The scene after the one stayed on fetches its clips whole, on a slow connection. */
  private fetchAhead(seq: number) {
    if (this.dwelt !== seq || seq !== this.seq || this.destroyed || !this.options.slow?.()) return;
    const after = this.options.after(this.at);
    const layer = after === undefined ? undefined : this.layers.get(this.options.key(after));
    if (layer && layer !== this.current) releaseMedia(layer.held);
  }

  /** Play animations from the next cue on, or land every cue on its end state. Loops change at once. */
  animate(on: boolean) {
    catchUp();
    this.options.still = !on;
    if (!on) this.finish();
    for (const layer of this.layers.values()) layer.timeline.loops(on);
  }

  finish() {
    this.current?.timeline.finish();
  }

  /** What the scene on screen has running: null while a cue loads. */
  running(): Running | null {
    if (!this.current || this.busy) return null;
    catchUp();
    return this.current.timeline.running();
  }

  /**
   * Pick up what another window showing the same beat has running, as it said at `since`
   * (performance.now()): once the last cue is on screen, unless another cue came meanwhile.
   */
  async resume(running: Running, since: number) {
    const seq = this.seq;
    await this.lastShow;
    if (seq !== this.seq || this.destroyed || !this.current || this.options.still) return;
    catchUp();
    this.current.timeline.resume(running, (performance.now() - since) / 1000);
  }

  destroy() {
    this.destroyed = true;
    window.clearTimeout(this.aheadTimer);
    window.clearTimeout(this.dwellTimer);
    for (const layer of this.layers.values()) this.unmountLayer(layer);
    for (const [element, { instance }] of this.mounting) {
      stopFetching(element);
      unmount(instance);
      element.remove();
    }
    this.mounting.clear();
    this.pending.clear();
    this.modules.clear();
    this.current = null;
  }

  private async ahead(seq: number) {
    if (seq !== this.seq || this.destroyed) return;
    const index = this.options.after(this.at);
    if (index === undefined) return;
    const layer = await this.layer(index, () => seq === this.seq);
    if (!layer || layer === this.current) return;
    restartPictures(layer.stopped);
    layer.timeline.hold();
    this.fetchAhead(seq);
  }

  /** Whether the stage keeps the scene of `key`: the one asked for, or the one after it. */
  private keeps(key: string): boolean {
    if (this.asked < 0) return true;
    const after = this.options.after(this.asked);
    return (
      key === this.options.key(this.asked) ||
      (after !== undefined && key === this.options.key(after))
    );
  }

  /** Stop what every scene the stage won't keep fetches, but the one on stage (cover). */
  private leave() {
    for (const layer of this.layers.values())
      if (layer !== this.current && !this.keeps(layer.key)) {
        stopPictures(layer.element, layer.stopped);
        // Its clips too, which a slow connection let come whole while the person stayed.
        if (this.options.hold) holdMedia(layer.element, layer.held);
      }
    for (const [element, { key, stopped }] of this.mounting)
      if (!this.keeps(key)) stopPictures(element, stopped);
  }

  /**
   * The slide on stage is out of sight, under a ghost, while the one asked for comes: its pictures
   * on their way stop too, unless the stage keeps it.
   */
  cover() {
    if (this.current && !this.keeps(this.current.key))
      stopPictures(this.current.element, this.current.stopped);
  }

  /** Scene `index` mounted, once its code has come, if it is still `wanted` by then. */
  private async layer(index: number, wanted: () => boolean): Promise<Layer | undefined> {
    const key = this.options.key(index);
    const mounted = this.pending.get(key);
    if (mounted) return mounted;
    // Its place in the deck now: a push while it loads may give `index` to another scene.
    const context = this.options.context(index);
    const module = await this.module(key, index);
    if (!module || this.destroyed || !wanted()) return undefined;
    // Mounted meanwhile, for another cue that wanted it.
    let pending = this.pending.get(key);
    if (!pending) {
      module.preload?.().catch((error) => console.warn('[tobos] preload failed', error));
      pending = this.mountLayer(key, index, context, module).catch((error) => {
        this.pending.delete(key);
        console.error(`[tobos] scene ${index} failed to show`, error);
        return undefined;
      });
      this.pending.set(key, pending);
    }
    return pending;
  }

  private module(key: string, index: number): Promise<SceneModule | undefined> {
    let module = this.modules.get(key);
    if (!module) {
      module = this.options.load(index).catch((error) => {
        // Asked for again, it is fetched again.
        this.modules.delete(key);
        console.error(`[tobos] scene ${index} failed to load`, error);
        return undefined;
      });
      this.modules.set(key, module);
    }
    return module;
  }

  private async mountLayer(
    key: string,
    index: number,
    context: DeckContext,
    module: SceneModule,
  ): Promise<Layer | undefined> {
    const element = document.createElement('div');
    element.className = 'tobos-layer';
    // For tests.
    element.dataset.scene = String(index);
    this.hide({ element });
    this.host.append(element);
    const props = $state<SceneProps>({ beat: module.beats[0]?.id ?? '', index: 0 });
    const instance = mount(module.default, {
      target: element,
      props,
      context: new Map([[DECK_CONTEXT, context]]),
    });
    flushSync();
    // Before the browser picks what to fetch, in a task after this one.
    const held = new Set<HTMLMediaElement>();
    if (this.options.hold) holdMedia(element, held);
    const stopped: Stopped = new Map();
    this.mounting.set(element, { instance, key, stopped });
    await mediaKnowTheirLength(element);
    // Destroyed meanwhile: already unmounted.
    if (!this.mounting.delete(element)) return undefined;
    // A push changed or took out the scene meanwhile, or the stage moved on from it: loaded again
    // if it comes back.
    if (!this.options.known(key) || !this.keeps(key)) {
      stopFetching(element);
      unmount(instance);
      element.remove();
      this.pending.delete(key);
      return undefined;
    }
    const timeline = new SceneTimeline(element, module.beats);
    timeline.loops(!this.options.still);
    // Its clips are made to fetch their whole file (playback.ts): not yet, off the screen.
    if (this.options.hold) holdMedia(element, held);
    const layer: Layer = {
      key,
      element,
      instance,
      timeline,
      props,
      module,
      held,
      stopped,
    };
    this.layers.set(key, layer);
    return layer;
  }

  private unmountLayer(layer: Layer) {
    layer.timeline.kill();
    stopFetching(layer.element);
    unmount(layer.instance);
    layer.element.remove();
    this.layers.delete(layer.key);
    this.pending.delete(layer.key);
  }

  /**
   * Keep the current scene and the next; drop the rest, each once its sound has faded out (it
   * goes with its elements), unless it is one of those two again by then.
   */
  private prune(scene: number) {
    const kept = (layer: Layer, now: number) => {
      if (layer === this.current) return true;
      const after = this.options.after(now);
      return after !== undefined && layer.key === this.options.key(after);
    };
    for (const layer of [...this.layers.values()]) {
      if (kept(layer, scene)) continue;
      const fading = layer.timeline.fading;
      if (!fading) this.unmountLayer(layer);
      else
        void fading.then(() => {
          if (this.layers.get(layer.key) === layer && !kept(layer, this.at))
            this.unmountLayer(layer);
        });
    }
  }

  private hide(layer: { element: HTMLElement; held?: Set<HTMLMediaElement> }) {
    layer.element.style.visibility = 'hidden';
    layer.element.inert = true;
    layer.element.setAttribute('aria-hidden', 'true');
    if (layer.held && this.options.hold) holdMedia(layer.element, layer.held);
  }

  private reveal(layer: Layer) {
    releaseMedia(layer.held);
    layer.element.style.visibility = '';
    layer.element.inert = false;
    layer.element.removeAttribute('aria-hidden');
  }
}
