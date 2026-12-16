import type { SharedManifest } from '@tobos/deck';
import type { DeckContext } from '../index.ts';
import {
  carry,
  cue as cueFor,
  firstShown,
  formatHash,
  nextScene,
  parseHash,
  same,
  sceneStep,
  shownFrom,
  step,
  type Cue,
  type Outline,
  type Position,
} from '../position.ts';
import { skeleton, unveil } from '../skeleton.ts';
import { followRealTime, Stage, type SceneModule } from '../stage.svelte.ts';
import { slow, watchConnection } from './connection.ts';
import { settled } from './ready.ts';
import { contextFor } from './shown.ts';

/** The deck's outline; `presenting`, its hidden scenes marked, for its steps to go over. */
export function outlineOf(manifest: SharedManifest, presenting = false): Outline {
  return {
    scenes: manifest.chapters.flatMap((c) =>
      c.scenes.map((s) => ({
        id: s.id,
        beats: s.beats,
        ...(presenting && s.hidden ? { hidden: true } : {}),
      })),
    ),
  };
}

export interface PlayerOptions {
  /** The audience's window or the presenter's: its steps go over the hidden scenes. */
  presenting?: boolean;
  still?: boolean;
  mountAhead?: boolean;
  /** Optional single-request bundle URL containing all initial scene modules. */
  bundle?: string;
  /**
   * A slide's ghost on the stage until its first scene is drawn, for a page someone watches; and
   * again over the slide stepped away from, while one asked for takes its time (WAIT_MS).
   */
  skeleton?: boolean;
  onMove?: (position: Position, cue: Cue) => void;
  /** A step forward on the last beat, which has nowhere to go: it finished what played there. */
  onLast?: () => void;
}

const scenesOf = (manifest: SharedManifest) => manifest.chapters.flatMap((c) => c.scenes);
const bundleCache = new Map<string, Promise<{ scenes?: Record<string, SceneModule> }>>();

/**
 * How long a slide asked for may take before a ghost takes the stage, rather than the slide
 * stepped away from staying as if nothing was asked. Sooner, the ghost would only flicker over
 * a slide that was a moment away, as one is coming back to a video's.
 */
const WAIT_MS = 300;

export class Player {
  /** The deck as the server last had it: its scenes read their place in it from here. */
  manifest: SharedManifest = $state.raw() as unknown as SharedManifest;
  outline: Outline;
  position: Position | null = null;
  readonly stage: Stage;
  /** What the manifest's addresses are relative to, once a push gave it; until then the page. */
  private base: string | undefined;
  /** How many times each scene's code failed to come, by its specifier. */
  private failures = new Map<string, number>();
  /** How many times each scene failed to show, its code or the scene itself, by its specifier. */
  private failedShows = new Map<string, number>();

  private options: PlayerOptions;
  private host: HTMLElement;
  private ghost: HTMLElement | undefined;
  /** The ghost over a slide stepped away from, while the one asked for is on its way. */
  private waiting: HTMLElement | undefined;
  /** Counting WAIT_MS from the first step the stage hasn't answered, not from each step after it. */
  private waitTimer = 0;
  /** Whether the stage has answered the last step: drawn what it asked for, or failed to. */
  private answered = true;

  constructor(host: HTMLElement, manifest: SharedManifest, options: PlayerOptions = {}) {
    this.options = options;
    this.host = host;
    if (options.presenting) followRealTime();
    if (options.skeleton) this.ghost = skeleton(host);
    if (!options.presenting && !options.still) watchConnection();
    this.manifest = manifest;
    this.outline = outlineOf(manifest, options.presenting);
    this.stage = new Stage(host, {
      key: (index) => this.key(index),
      known: (key) => scenesOf(this.manifest).some((_, index) => this.key(index) === key),
      load: (index) => this.load(index),
      after: (index) => nextScene(this.outline, index, 1),
      context: (index) => this.context(index),
      mountAhead: options.mountAhead,
      still: options.still,
      // Presenting, the next scene's video is there whole the moment it plays.
      hold: !options.presenting && !options.still,
      slow,
    });
    if (options.skeleton) this.stage.holdAhead();
  }

  /** Its id and its module's address, which a build makes new whenever what the scene shows changes. */
  private key(index: number): string {
    const scene = scenesOf(this.manifest)[index]!;
    return `${scene.id} ${this.manifest.imports[scene.module]}`;
  }

  load(index: number): Promise<SceneModule> {
    const specifier = scenesOf(this.manifest)[index]!.module;
    const failed = this.failures.get(specifier) ?? 0;
    if (!this.base && !failed && this.options.bundle) {
      const bundleUrl = new URL(this.options.bundle, document.baseURI).href;
      let pending = bundleCache.get(bundleUrl);
      if (!pending) {
        pending = (
          import(/* @vite-ignore */ bundleUrl) as Promise<{ scenes?: Record<string, SceneModule> }>
        ).catch((err) => {
          bundleCache.delete(bundleUrl);
          throw err;
        });
        bundleCache.set(bundleUrl, pending);
      }
      return pending
        .then((mod) => {
          const found = mod.scenes?.[specifier];
          if (found) return found;
          return this.loadDirect(specifier, failed);
        })
        .catch(() => this.loadDirect(specifier, failed));
    }
    return this.loadDirect(specifier, failed);
  }

  private loadDirect(specifier: string, failed: number): Promise<SceneModule> {
    // After a push, at its address: the page's import map has the addresses it was opened with.
    let url = this.base ? new URL(this.manifest.imports[specifier]!, this.base).href : specifier;
    // The browser keeps a scene's code that didn't come as failed for good: asked for again, at an
    // address of its own.
    if (failed) {
      const address = new URL(this.manifest.imports[specifier]!, this.base ?? document.baseURI);
      address.searchParams.set('again', String(failed));
      url = address.href;
    }
    return (import(/* @vite-ignore */ url) as Promise<SceneModule>).catch((error: unknown) => {
      this.failures.set(specifier, failed + 1);
      throw error;
    });
  }

  /** Read from the manifest each time, so a push shows at once. A scene taken out keeps its last place. */
  private context(index: number): DeckContext {
    const id = scenesOf(this.manifest)[index]!.id;
    let last = contextFor(this.manifest, index, this.options.presenting);
    const now = () => {
      const at = scenesOf(this.manifest).findIndex((s) => s.id === id);
      if (at !== -1) last = contextFor(this.manifest, at, this.options.presenting);
      return last;
    };
    return {
      get title() {
        return now().title;
      },
      get chapters() {
        return now().chapters;
      },
      get chapter() {
        return now().chapter;
      },
      get scene() {
        return now().scene;
      },
    };
  }

  get hash(): string {
    return this.position ? formatHash(this.outline, this.position) : '';
  }

  /** Go to a position. Only a single step forward animates, unless told otherwise. */
  go(to: Position, animate?: boolean): Promise<void> {
    if (same(this.position, to) && animate === undefined) return Promise.resolve();
    const cue = cueFor(this.outline, this.position, to);
    if (animate !== undefined) cue.animate = animate;
    this.position = to;
    this.options.onMove?.(to, cue);
    const shown = this.stage.show(cue);
    if (!this.ghost) {
      if (this.options.skeleton) this.wait(shown, to);
      return shown.then(() => undefined);
    }
    return shown.then((outcome) => {
      // Overtaken: the step after it answers, whatever position it asked for.
      if (outcome === 'overtaken' || this.position !== to) return;
      if (outcome !== 'failed') return this.drawn();
      // The first slide didn't load: its ghost says so, as a step's does, until the next step.
      this.waiting = this.ghost;
      this.ghost = undefined;
      this.stage.releaseAhead();
      this.failed(to);
    });
  }

  /**
   * The ghost fades once what the stage shows has its fonts and pictures drawn, or after 3 s: a
   * slide's text shouldn't wait behind it for a video an iPhone loads no frame of until it plays.
   */
  private drawn() {
    const ghost = this.ghost;
    if (!ghost) return;
    this.ghost = undefined;
    void settled(this.host, 3000).then(() => {
      unveil(ghost);
      this.stage.releaseAhead();
    });
  }

  /**
   * A ghost over the stage once it has kept the person waiting WAIT_MS, however many steps they
   * took meanwhile, until the last one asked for is drawn, whose pictures then come in their own
   * time. Over a scene that failed to load, it stays, still, and says so, until the next step.
   */
  private wait(shown: Promise<'shown' | 'overtaken' | 'failed'>, to: Position) {
    this.answered = false;
    // Under the ghost already: what this step leaves on stage is out of sight too, and the ghost
    // waits for this step, not the one that failed.
    if (this.waiting) {
      this.waiting.classList.remove('tobos-failed');
      this.waiting.querySelector('.tobos-failed-note')?.remove();
      this.stage.cover();
    }
    if (!this.waitTimer && !this.waiting)
      this.waitTimer = window.setTimeout(() => {
        this.waitTimer = 0;
        if (this.answered) return;
        this.waiting = skeleton(this.host);
        this.waiting.classList.add('tobos-arrive');
        this.stage.cover();
      }, WAIT_MS);
    void shown.then((outcome) => {
      // Overtaken: the step after it answers for both.
      if (outcome === 'overtaken' || this.position !== to) return;
      this.answered = true;
      window.clearTimeout(this.waitTimer);
      this.waitTimer = 0;
      if (outcome === 'failed') return this.failed(to);
      if (this.waiting) unveil(this.waiting);
      this.waiting = undefined;
    });
  }

  /**
   * The slide asked for didn't load: a ghost that no longer pulses, and says so, rather than the
   * slide it was asked from under an outline that has moved on. Asked for again, it loads again.
   */
  private failed(to: Position) {
    if (!this.waiting) {
      this.waiting = skeleton(this.host);
      this.waiting.classList.add('tobos-arrive');
    }
    this.waiting.classList.add('tobos-failed');
    const note = document.createElement('p');
    note.className = 'tobos-failed-note';
    // Asked for again, its code comes at an address of its own; what it imports doesn't, which only
    // a page loaded afresh asks for again.
    const specifier = scenesOf(this.manifest)[to.scene]?.module ?? '';
    const shows = (this.failedShows.get(specifier) ?? 0) + 1;
    this.failedShows.set(specifier, shows);
    note.textContent =
      shows > 1
        ? 'This slide didn’t load. Reload the page to try again.'
        : 'This slide didn’t load. Go to it again to retry.';
    this.waiting.append(note);
  }

  goHash(hash: string, animate?: boolean): Promise<void> {
    return this.go(this.positionOf(hash), animate);
  }

  /** Where `hash` is, hidden scene or not; a hash that names nothing is the first that shows. */
  positionOf(hash: string): Position {
    return parseHash(this.outline, hash) ?? firstShown(this.outline);
  }

  /** Where presenting begins in a window opened on `hash`: past a hidden scene, at the next that shows. */
  startOf(hash: string): Position {
    return shownFrom(this.outline, this.positionOf(hash));
  }

  step(delta: 1 | -1) {
    if (delta === 1 && this.stage.shown?.timeline.playing) {
      this.stage.finish();
    }
    const to = step(this.outline, this.position ?? firstShown(this.outline), delta);
    if (delta === 1 && same(this.position, to)) this.options.onLast?.();
    return this.go(to);
  }

  stepScene(delta: 1 | -1) {
    return this.go(sceneStep(this.outline, this.position ?? firstShown(this.outline), delta));
  }

  /**
   * Follow a push. A scene whose key changed is shown anew at the same beat. What the page's
   * import map fixed at the addresses it opened with needs a fresh page, which the caller loads: a
   * package's module, the master's styles, and in a build that isn't linked the deck's own
   * modules that aren't scenes, and its media.
   */
  async update(next: SharedManifest, base: string): Promise<'same' | 'swapped' | 'reload'> {
    const before = this.manifest;
    const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
    const fixed = (key: string, m: SharedManifest) =>
      !(next.linked && key.startsWith('@deck/')) && !scenesOf(m).some((s) => s.module === key);
    const keys = new Set([...Object.keys(before.imports), ...Object.keys(next.imports)]);
    if (
      [...keys].some(
        (key) =>
          before.imports[key] !== next.imports[key] &&
          (key in next.imports ? fixed(key, next) : fixed(key, before)),
      ) ||
      differ(before.styles, next.styles) ||
      (!next.linked && differ(before.media, next.media))
    )
      return 'reload';

    const outline = outlineOf(next, this.options.presenting);
    if (!outline.scenes.length) return 'reload';
    // A scene just hidden while it's on stays on: the next step goes on from it. One gone is
    // carried by beat count, which may land in a hidden scene: then at the next that shows.
    const id = this.position && this.outline.scenes[this.position.scene]?.id;
    const carried = this.position ? carry(this.outline, outline, this.position) : undefined;
    const position = !carried
      ? firstShown(outline)
      : outline.scenes.some((s) => s.id === id)
        ? carried
        : shownFrom(outline, carried);
    const was = this.position && { key: this.key(this.position.scene), beat: this.position.beat };
    this.base = base;
    this.manifest = next;
    this.outline = outline;
    // Not while it is still on its way to the screen: shown again, it takes the same load.
    if (
      was &&
      !this.stage.busy &&
      was.key === this.key(position.scene) &&
      was.beat === position.beat
    ) {
      this.position = position;
      this.stage.moved(position.scene);
      return 'same';
    }
    this.position = null;
    await this.go(position, false);
    return 'swapped';
  }

  destroy() {
    this.stage.destroy();
  }
}
