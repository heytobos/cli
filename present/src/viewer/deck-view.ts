import { letterbox } from '../letterbox.ts';
import { cropOf, showMarks, wordsUnder } from './comment-marks.ts';
import { markFromQuery, type Mark } from './mark.ts';
import { onSoundRefused } from '../playback.ts';
import { formatHash, parseHash, same, START } from '../position.ts';
import { showHash } from './address.ts';
import type { View, ViewerConfig } from './config.ts';
import {
  action,
  actionIn,
  actionMessage,
  ARRANGING,
  moveOf,
  ownerOf,
  PRESSED,
  type Action,
} from './keys.ts';
import { follow } from './live.ts';
import { Player } from './player.svelte.ts';
import { settled } from './ready.ts';
import { pinchZoom } from './pinch.ts';
import { introduceAudience } from './screens.ts';
import { joinWindows, type BeatRef } from './windows.ts';
import { onSwipe, onTap } from './taps.ts';

/**
 * The deck on one stage: the plain view, the audience window, and the view render uses. Only the
 * audience shares its beat, with the presenter's view: the plain view keeps its own, so two of
 * them open on one deck don't move together, nor steer a show.
 */
export function showDeck(root: HTMLElement, config: ViewerConfig, view: View) {
  const box = letterbox(root);
  const { stage } = box;
  const render = view === 'render';
  if (!render) pinchZoom(root, box);
  // A share link shows no poll, nor a hidden scene: of a deck that is only those, nothing. It says
  // so, and opens afresh once a push brings something to show.
  if (
    config.shared &&
    !render &&
    !config.manifest.chapters.some((chapter) => chapter.scenes.length)
  ) {
    const nothing = document.createElement('p');
    nothing.className = 'tobos-nothing tobos-chrome on-ink';
    nothing.textContent =
      'Nothing to show here yet: each scene is a poll, which shows only while the deck is presented.';
    root.append(nothing);
    follow(
      config,
      () => [],
      () => location.reload(),
    );
    return;
  }
  if (view === 'audience' || render) document.documentElement.classList.add('tobos-no-cursor');

  let sync: ReturnType<typeof joinWindows> | null = null;
  let caption: { moved: () => void } | undefined;
  let bar: { moved: () => void } | undefined;
  let currentRev = config.rev;
  const embedded = window.parent !== window;
  // Embedded, the stage has no black bars: the box around it is 16:9 already, and the sub-pixel
  // it misses by would show as a black line.
  if (embedded) document.documentElement.classList.add('tobos-embedded');
  const player: Player = new Player(stage, config.manifest, {
    presenting: view === 'audience',
    mountAhead: !render,
    skeleton: !render,
    still: render,
    bundle: config.bundle,
    onMove: (position) => {
      caption?.moved();
      bar?.moved();
      const hash = formatHash(player.outline, position);
      showHash(hash);
      if (!applyingRemote) sync?.publish(refOf());
      if (embedded)
        window.parent.postMessage({ type: 'tobos:position', hash, rev: currentRev }, '*');
    },
    // A step on the last beat moves nothing, so publishes nothing: it is said by itself.
    onLast: () => sync?.finish(),
  });

  let applyingRemote = false;
  const refOf = (): BeatRef => {
    const p = player.position ?? START;
    const scene = player.outline.scenes[p.scene]!;
    return { scene: scene.id, beat: scene.beats[p.beat]! };
  };

  // A comment's picture, for its AI: the render link's mark drawn, the slide cropped round it.
  const asked = render ? markFromQuery(new URLSearchParams(location.search).get('mark')) : null;
  // The audience may open on a hidden scene's beat: presenting begins at the next that shows.
  const ready = player.go(player.startOf(location.hash));

  if (render) {
    // The API `tobos render` drives: goto and sample say whether the frame was drawn in time.
    /** Draw marks on the slide, cropped round the first or not. */
    const mark = (marks: Mark[], crop: boolean) => {
      document.documentElement.style.overflow = 'hidden';
      showMarks(root, stage, marks, crop ? cropOf(marks[0]!) : null);
    };
    (window as unknown as { __tobos: unknown }).__tobos = {
      ready: ready.then(async () => {
        await settled(stage);
        if (asked) mark([asked], true);
      }),
      mark,
      async goto(hash: string) {
        await player.goHash(hash, false);
        return settled(stage);
      },
      async sample(hash: string, progress: number) {
        const position = parseHash(player.outline, hash) ?? START;
        // Frames of one beat in a row: move only for the first, so a video seeks once a frame.
        if (!same(player.position, position)) await player.go(position, false);
        player.stage.timeline?.sample(position.beat, progress);
        return settled(stage);
      },
    };
    return;
  }

  const shared = Boolean(config.shared);
  if (view === 'audience') {
    sync = joinWindows(config.deck, view, {
      current: () => (player.position ? refOf() : null),
      running: () => player.stage.running(),
      onState: (at, pickUp) => {
        // go() reports the move synchronously, before the scene has loaded. Only that report is
        // the other window's: a click here while the scene still loads is this window's own.
        applyingRemote = true;
        try {
          void player.go(player.positionOf(`#${at.scene}/${at.beat}`));
        } finally {
          applyingRemote = false;
        }
        if (pickUp) void player.stage.resume(pickUp.running, pickUp.since);
      },
      onEnd: () => window.close(),
      onFinish: () => player.stage.finish(),
      onPresenter: introduceAudience,
      onAnimate: (on) => player.stage.animate(on),
    });
    introduceAudience();
  }

  window.addEventListener('hashchange', () => {
    const position = parseHash(player.outline, location.hash);
    if (position) player.go(position);
  });

  // An iPhone has no fullscreen for a page, nor the deck page's preview: there, F does nothing.
  // Refused in the projector, as F in the presenter's view is outside Chromium, the presenter's
  // view hears so.
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else
      document.documentElement.requestFullscreen?.().catch(() => {
        if (view === 'audience') sync?.refused();
      });
  };

  const run = (what: Action) => {
    const move = moveOf(what);
    if (move?.by === 'beat') player.step(move.delta);
    else if (move) player.stepScene(move.delta);
    else if (what === 'fullscreen') toggleFullscreen();
    else if (what === 'guides') document.documentElement.classList.toggle('tobos-guides');
  };

  let arranging = false;
  let commenting = false;
  window.addEventListener('message', (event) => {
    const data = event.data as { type?: string; hash?: string; on?: unknown } | null;
    if (data?.type === 'tobos:goto' && typeof data.hash === 'string')
      player.goHash(data.hash, false);
    // A key pressed on the deck's page around this preview, or F in the presenter's view.
    const what = actionIn(data);
    if (what && ownerOf(what) === 'slides') run(what);
    if (data?.type === 'tobos:animate') player.stage.animate(Boolean(data.on));
    if (data?.type === 'tobos:arranging') arranging = Boolean(data.on);
    if (data?.type === 'tobos:commenting') commenting = Boolean(data.on);
    // The deck's page asks what is under a comment's mark, as the person makes it.
    if (
      data?.type === 'tobos:words' &&
      embedded &&
      event.source === window.parent &&
      view === 'deck' &&
      !shared
    ) {
      const { id, mark } = data as unknown as { id: unknown; mark: Mark };
      let words = null;
      try {
        // Not while a scene is on its way: the stage shows the one before still.
        if (!player.stage.busy) words = wordsUnder(stage, mark);
      } catch {
        // Nothing read: the comment goes without them.
      }
      window.parent.postMessage({ type: 'tobos:words', id, words }, event.origin);
    }
    if (data?.type === 'tobos:hello' && embedded && player.hash)
      window.parent.postMessage(
        { type: 'tobos:position', hash: player.hash, rev: currentRev },
        '*',
      );
  });

  // In the deck page's preview, a right click on the slide is the page's: "Comment here", there,
  // only while the page takes comments (not for a viewer, a presenter, a frozen deck or a theme).
  if (view === 'deck' && embedded && !shared)
    window.addEventListener('contextmenu', (event) => {
      if (!commenting) return;
      const frame = stage.getBoundingClientRect();
      const scale = frame.width / 1920 || 1;
      event.preventDefault();
      window.parent.postMessage(
        {
          type: 'tobos:context',
          x: Math.max(0, Math.min(1920, (event.clientX - frame.left) / scale)),
          y: Math.max(0, Math.min(1080, (event.clientY - frame.top) / scale)),
        },
        '*',
      );
    });

  window.addEventListener('keydown', (event) => {
    const page = view === 'deck' && embedded && !shared;
    const what = action(event, page && arranging);
    if (!what) return;
    if (moveOf(what)) event.preventDefault();
    if (ownerOf(what) === 'slides') {
      // Esc lets go of the scenes selected or a comment's menu on the page around it too.
      if (what === 'end' && page && (arranging || commenting))
        window.parent.postMessage(actionMessage(what), '*');
      return run(what);
    }
    // Presenting and arranging are the deck page's: in its preview, the key press is the page's
    // too, so it may open the projector. A viewer on its own presents nothing.
    if (!page) return;
    // Arranging's and commenting's keys only while the page takes them, so they stay the slides'
    // otherwise, but ⌘Z and ⇧⌘Z, which the page's other changes have too; and Enter on a slide's own
    // control presses it.
    if (ARRANGING.has(what) && !arranging && what !== 'undo' && what !== 'redo') return;
    if ((what === 'comment' || what === 'comment-lock') && !commenting) return;
    if (what === 'rename' && (event.target as Element | null)?.closest?.(PRESSED)) return;
    event.preventDefault();
    window.parent.postMessage(actionMessage(what), '*');
  });
  if (view === 'audience') {
    // Esc stops presenting. On release, so the same press doesn't also leave fullscreen elsewhere.
    // Opened in the deck page's own tab (`back`), it goes back to that page: closing would take
    // the person's tab with it, or do nothing.
    (navigator as unknown as { keyboard?: { lock?: (keys: string[]) => Promise<void> } }).keyboard
      ?.lock?.(['Escape'])
      .catch(() => undefined);
    window.addEventListener('keyup', (event) => {
      if (event.key === 'Escape') {
        sync?.end();
        if (new URLSearchParams(location.search).has('back')) history.back();
        else window.close();
      }
    });
  }

  // A phone's Safari has no fullscreen for a page: no hint there, its click steps.
  if (view === 'audience' && document.fullscreenEnabled) {
    // Opened by a key press elsewhere, the audience can't go fullscreen by itself: its first
    // click does that, rather than step. Shown again once out of fullscreen: without the lock
    // above, the browser takes Esc to leave fullscreen, and only the next one reaches the page.
    const hint = document.createElement('div');
    hint.className = 'tobos-fullscreen-hint tobos-chrome on-ink';
    hint.textContent = 'Click or press F for fullscreen · Esc to end';
    root.append(hint);
    let timer = 0;
    const show = () => {
      hint.classList.add('tobos-shown');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => hint.classList.remove('tobos-shown'), 4000);
    };
    show();
    root.addEventListener('pointermove', show);
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) show();
    });
  }
  // Not in the room, nor to anyone who can't change the deck: they can do nothing about it.
  if (view === 'deck' && config.edits) {
    const crashed = document.createElement('div');
    crashed.className = 'tobos-crash-note tobos-chrome';
    crashed.innerHTML =
      '<div class="alert">An animation on this slide seems to crash. The cause is in the slide, not in Tobos. Please ask your AI to review it.</div>';
    root.append(crashed);
  }
  // Until the window has had a click or key press, a sound the browser refuses waits for one.
  const soundHint = document.createElement('div');
  soundHint.className = 'tobos-sound-hint tobos-chrome on-ink';
  soundHint.textContent = 'Click for sound';
  soundHint.hidden = true;
  root.append(soundHint);
  onSoundRefused(() => (soundHint.hidden = false));
  for (const type of ['pointerup', 'keydown'] as const)
    window.addEventListener(type, () => (soundHint.hidden = true));
  onTap(root, (delta) => {
    if (view === 'audience' && !document.fullscreenElement && document.fullscreenEnabled)
      toggleFullscreen();
    else player.step(delta);
  });
  // A swipe only steps: the browser may not count the end of a moving finger as the tap that
  // fullscreen, or sound, wants.
  onSwipe(root, (delta) => player.step(delta));
  // Embedded, the deck page has its own controls and captions: the slide alone.
  if (config.shared && !embedded) {
    const sharedConfig = config.shared;
    const barThere = import('./share-bar.ts').then(({ shareBar }) => {
      bar = shareBar(root, sharedConfig, (on) => player.stage.animate(on), toggleFullscreen, {
        manifest: () => player.manifest,
        scene: () => player.position?.scene,
        beat: () => player.position?.beat,
        go: (scene) => void player.go({ scene, beat: 0 }),
        goTo: (scene, beat) => void player.go({ scene, beat }),
        load: (scene) => player.load(scene),
      });
      bar.moved();
    });
    // After the bar, which its button goes in; without it if the bar didn't load.
    void Promise.all([import('./captions.ts'), barThere.catch(() => {})]).then(([{ captions }]) => {
      caption = captions(root, sharedConfig.captions ?? {}, {
        scenes: () => player.manifest.chapters.flatMap((c) => c.scenes),
        scene: () => player.position?.scene,
        beat: () => player.position?.beat,
        step: (delta) => player.step(delta),
        goTo: (scene, beat) => void player.go({ scene, beat }),
      });
      caption.moved();
    });
  }
  follow(
    config,
    () => [player],
    (rev) => {
      currentRev = rev;
      bar?.moved();
      if (embedded)
        window.parent.postMessage({ type: 'tobos:position', hash: player.hash, rev }, '*');
    },
  );
}
