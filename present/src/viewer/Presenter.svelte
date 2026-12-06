<script lang="ts">
  import { tooltip } from '@tobos/site/tooltip';
  import AArrowDown from '@lucide/svelte/icons/a-arrow-down';
  import AArrowUp from '@lucide/svelte/icons/a-arrow-up';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Square from '@lucide/svelte/icons/square';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { Attachment } from 'svelte/attachments';
  import BeatStrip from '@tobos/site/BeatStrip.svelte';
  import { grow } from '@tobos/site/grow';
  import { letterbox } from '../letterbox.ts';
  import {
    firstShown,
    formatHash,
    parseHash,
    same,
    sceneStep,
    START,
    step,
    type Outline,
    type Position,
  } from '../position.ts';
  import { liveResults } from '../responses.svelte.ts';
  import { projectorUrl, showHash, type ViewerConfig } from './config.ts';
  import { Confirm } from './confirm.svelte.ts';
  import { duration, NEW_TIMER, reset, seconds, started, toggled } from './timer.ts';
  import {
    action,
    actionMessage,
    moveOf,
    presenterKey,
    type Move,
    type PresenterKey,
  } from './keys.ts';
  import {
    arrange,
    DEFAULT_LAYOUT,
    dragLeft,
    dragNext,
    dragSlide,
    GUTTER,
    loadAnimate,
    loadLayout,
    noteSize,
    NOTE_SIZES,
    saveAnimate,
    saveLayout,
    type Layout,
  } from './layout.ts';
  import { follow } from './live.ts';
  import { silenceWindow } from '../playback.ts';
  import { listen } from './events.ts';
  import { Player } from './player.svelte.ts';
  import { audienceIn, openAudience } from './screens.ts';
  import SparklesOff from './SparklesOff.svelte';
  import { joinWindows, type BeatRef } from './windows.ts';

  let { config }: { config: ViewerConfig } = $props();

  let currentBox: HTMLElement;
  let nextBox: HTMLElement;
  let position = $state<Position>(START);
  let outline = $state<Outline>({ scenes: [] });
  let chapters = $state<ViewerConfig['manifest']['chapters']>([]);
  let title = $state('');
  let atEnd = $state(false);
  /** The audience window, when this one opened it or the audience made itself known (screens.ts). */
  let audience = $state<Window | null>(null);
  /** Whether an audience window is open, whichever window opened it. */
  let audienceOpen = $state(false);
  /** The audience refused fullscreen to F here, as outside Chromium: it takes a click there. */
  let fullscreenRefused = $state(false);
  let now = $state(Date.now());

  let current: Player;
  let next: Player;
  let sync: ReturnType<typeof joinWindows>;

  /** The scene's number in the outline, of all of them: a hidden scene keeps its number and counts. */
  const total = $derived(outline.scenes.length);
  const at = $derived(total ? position.scene + 1 : 0);
  const hiddenHere = $derived(!!outline.scenes[position.scene]?.hidden);
  const showing = $derived(audience !== null || audienceOpen);
  const results = liveResults();
  const scenes = $derived(chapters.flatMap((c) => c.scenes));
  const hasActivities = $derived(scenes.some((s) => s.activity));
  /** The chapter the stage is in, its heading lit. */
  const chapterHere = $derived.by(() => {
    let n = 0;
    return chapters.findIndex((c) => position.scene < (n += c.scenes.length));
  });
  /** The scene list's numbers line up: each is as wide as the last one. */
  const digits = $derived(String(scenes.length).length);
  /** Each scene's notes, by its id, in their paragraphs: the speaker's notes (notes.ts). */
  let notes = $state<Record<string, string[]>>({});
  const notesHere = $derived.by(() => {
    const id = scenes[position.scene]?.id ?? '';
    return Object.hasOwn(notes, id) ? notes[id]! : [];
  });
  /** The current scene's poll, open on each of its beats while presenting. */
  const activityHere = $derived(scenes[position.scene]?.activity);
  /** Answers in the session, to every poll: before Present, what is left from the last one. */
  const answeredAll = $derived(
    Object.values(results.activities).reduce((sum, a) => sum + a.answered, 0),
  );
  /** The room: "312 joined · 204 answered", this scene's while presenting. */
  const room = $derived(
    !showing
      ? `${results.joined} joined · ${answeredAll} answered`
      : activityHere
        ? `${results.joined} joined · ${results.activities[activityHere.id]?.answered ?? 0} answered`
        : `${results.joined} joined`,
  );
  /**
   * Answers the room has given in this session, or the last one: New session is offered once
   * there are some. Not who joined: phones still following are in the next session too.
   */
  const answered = $derived(Object.keys(results.activities).length > 0);

  /** The timer, from the first Present; the clock beside it is the time of day. */
  let timer = $state.raw(NEW_TIMER);
  const elapsed = $derived(seconds(timer, now));
  const pauseTimer = () => (timer = toggled(timer, (now = Date.now())));
  const resetting = new Confirm(3000);
  const stopping = new Confirm(3000);

  /** The layout: the dividers where they were dragged, and the notes' size, in this browser. */
  const storage = () => {
    try {
      return typeof localStorage === 'undefined' ? undefined : localStorage;
    } catch {
      // Reading it throws where the browser blocks a site's data: the layout then holds until the page goes.
      return undefined;
    }
  };
  let layout = $state<Layout>(loadLayout(storage()));
  let mainWidth = $state(0);
  let mainHeight = $state(0);
  let nowLabel = $state(0);
  let dragging = $state<'left' | 'slide' | 'next' | null>(null);
  let mainEl: HTMLElement;
  /**
   * Whether the slides play their animations, or land each step on its end state: in the room and
   * on Now alike, which shows what the room does. This browser remembers it, as it does the layout.
   */
  let animate = $state(loadAnimate(storage()));
  function toggleAnimate() {
    animate = !animate;
    sync.animate(animate);
    current.stage.animate(animate);
    saveAnimate(storage(), animate);
  }

  /** Notes come from the server, with a live deck: without, the slide takes the column. */
  const hasNotes = $derived(!!(config.live && config.events));
  /** Next's caption's height: Next is as large as the column leaves it under the caption. */
  let nextHead = $state(0);
  const sized = $derived(
    arrange(layout, {
      width: mainWidth,
      height: mainHeight,
      label: nowLabel + 8,
      notes: hasNotes,
      // Next's caption and its gap, and the room under it for its ring, clear of the divider.
      nextLabel: nextHead + 8 + 8,
    }),
  );

  function relayout(change: Partial<Layout>) {
    layout = { ...layout, ...change };
    saveLayout(storage(), layout);
  }

  /**
   * The layout a divider sets, put at `at` of `size`, each keeping what the other set: the
   * columns' sets the width; the slide's sets the slide's height, as far as the column's width lets
   * it, so the notes below keep the column's whole width; Next's sets Next's height, as far as its
   * column's width lets it, and the scenes take the rest. A column never dragged widens or narrows
   * to the slide instead, so no ground opens beside it.
   */
  const dividerAt = {
    left: (at: number, size: number): Partial<Layout> => ({ left: dragLeft(at, size) }),
    slide: (at: number, size: number): Partial<Layout> => ({ slide: dragSlide(at, size) }),
    next: (at: number, size: number): Partial<Layout> => ({ next: dragNext(at, size) }),
  };
  /** Where Next's divider is: under Next's caption and frame. */
  const nextAt = $derived(nextHead + 8 + (sized.next * 9) / 16 + 8 + GUTTER / 2);
  /** A double click on any divider fits them all again. */
  const fitAgain = () =>
    relayout({ left: DEFAULT_LAYOUT.left, slide: DEFAULT_LAYOUT.slide, next: DEFAULT_LAYOUT.next });

  /**
   * A divider follows the pointer while it is down, once a frame however often the pointer moves,
   * as each move lays both slides out again; a double click puts it back.
   */
  function drag(which: 'left' | 'slide' | 'next', event: PointerEvent) {
    const gutter = event.currentTarget as HTMLElement;
    const across = which === 'left';
    const area = (across ? mainEl : gutter.parentElement!).getBoundingClientRect();
    const own = gutter.getBoundingClientRect();
    // Where on the divider it was taken hold of, so it doesn't jump to put its middle there.
    const held = across
      ? event.clientX - own.left - own.width / 2
      : event.clientY - own.top - own.height / 2;
    gutter.setPointerCapture(event.pointerId);
    dragging = which;
    let frame = 0;
    let latest = event;
    const place = (e: PointerEvent) => {
      const change = across
        ? dividerAt.left(e.clientX - held - area.left, area.width)
        : dividerAt[which](e.clientY - held - area.top, area.height);
      layout = { ...layout, ...change };
    };
    const onMove = (e: PointerEvent) => {
      latest = e;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        place(latest);
      });
    };
    const onUp = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      // Where it was let go, the frame not yet drawn; a click without a move changes nothing.
      if (latest !== event) place(latest);
      dragging = null;
      // A click on a divider focuses it; the arrows go back to the stage once it is let go.
      gutter.blur();
      saveLayout(storage(), layout);
      gutter.removeEventListener('pointermove', onMove);
      gutter.removeEventListener('lostpointercapture', onUp);
    };
    gutter.addEventListener('pointermove', onMove);
    // Let go, cancelled, or the capture lost any other way: the drag ends.
    gutter.addEventListener('lostpointercapture', onUp);
  }

  /** By keyboard, a divider in focus moves with its arrows, not the stage. */
  function nudge(which: 'left' | 'slide' | 'next', event: KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (which === 'left')
      relayout(dividerAt.left(sized.left + GUTTER / 2 + by * 0.02 * mainWidth, mainWidth));
    else if (which === 'next')
      relayout(dividerAt.next(nextAt + by * 0.02 * mainHeight, mainHeight));
    else relayout(dividerAt.slide(sized.pane + GUTTER / 2 + by * 0.02 * mainHeight, mainHeight));
  }

  /** The notes: their place kept through a scene's beats, and how many paragraphs are below. */
  let notesEl = $state<HTMLElement>();
  let notesBelow = $state(0);
  let notesAbove = $state(false);
  const sceneId = $derived(scenes[position.scene]?.id);

  function measureNotes() {
    const n = notesEl;
    if (!n) return;
    notesAbove = n.scrollTop > 4;
    const more = n.scrollTop + n.clientHeight < n.scrollHeight - 4;
    const fold = n.scrollTop + n.clientHeight - 24;
    notesBelow = more
      ? Math.max(1, [...n.querySelectorAll('p')].filter((p) => p.offsetTop > fold).length)
      : 0;
  }

  /**
   * ⇧↓ and ⇧↑: to the next paragraph that starts below the top, or the one before, set just under
   * the top's fade.
   */
  function scrollNotes(by: 1 | -1) {
    const n = notesEl;
    if (!n) return;
    const fade = 1.2 * layout.notes;
    const tops = [...n.querySelectorAll('p')].map((p) => Math.max(0, p.offsetTop - fade));
    const to =
      by > 0
        ? tops.find((t) => t > n.scrollTop + 4)
        : tops.filter((t) => t < n.scrollTop - 4).at(-1);
    n.scrollTo({ top: to ?? (by > 0 ? n.scrollHeight : 0), behavior: 'smooth' });
  }

  $effect(() => {
    void sceneId;
    untrack(() => {
      if (notesEl) notesEl.scrollTop = 0;
    });
  });
  $effect(() => {
    void [notesHere, layout.notes, sized];
    untrack(() => void tick().then(measureNotes));
  });

  /**
   * Scenes the audience has seen, while presenting: listed grey, as done. Presenting begun or
   * joined mid-way, those before it showed.
   */
  const seen = new SvelteSet<string>();
  function markSeen(at: Position) {
    const all = current.outline.scenes;
    if (!seen.size) for (let s = 0; s < at.scene; s++) if (!all[s]!.hidden) seen.add(all[s]!.id);
    if (all[at.scene]) seen.add(all[at.scene]!.id);
  }
  $effect(() => {
    if (showing) untrack(() => markSeen(position));
  });

  /**
   * Where the presenter was before a jump in the list, as a hash: Back (⌫) goes there, until they
   * go on to another scene.
   */
  let back = $state<string | null>(null);
  const backTo = $derived(back === null ? undefined : parseHash(outline, back));

  /** The list follows the stage: the current scene a third of the way down, under its chapter. */
  let nav = $state<HTMLElement>();
  let moreScenes = $state(false);
  /** A scroll of the list by hand holds it there a few seconds; a key press lets it follow again. */
  let heldUntil = 0;
  let fromList = false;
  let listed = false;

  /** A chapter's heading's height: none in a deck with no chapters, whose one has no title. */
  const headingOf = (section: Element) =>
    section.querySelector<HTMLElement>('h3')?.offsetHeight ?? 0;
  /** How far below a row's chapter heading, stuck on top, the row has to be to show whole. */
  const underHeading = (li: HTMLElement) => headingOf(li.closest('section')!) + 8;

  /** A scroll that leaves whole rows under the chapter's heading: its start, or a row just clear of it. */
  function listTarget(list: HTMLElement, li: HTMLElement): number {
    const head = underHeading(li);
    const want = Math.max(0, li.offsetTop - Math.max(list.clientHeight / 3, head));
    const marks = [...list.querySelectorAll('section')].flatMap((section) => {
      const h = headingOf(section);
      const rows = [...section.querySelectorAll('li')].slice(1);
      return [section.offsetTop, ...rows.map((r) => r.offsetTop - h)];
    });
    const most = list.scrollHeight - list.clientHeight;
    const to = Math.max(0, ...marks.filter((m) => m <= Math.min(want, most)));
    return to + list.clientHeight >= li.offsetTop + li.offsetHeight + 8 ? to : want;
  }

  function followList(smooth: boolean) {
    const list = nav;
    const li = list?.querySelector<HTMLElement>('li.current');
    if (!list || !li || Date.now() < heldUntil) return;
    const head = underHeading(li);
    const top = li.offsetTop;
    const bottom = top + li.offsetHeight;
    if (
      top < list.scrollTop + Math.max(40, head) ||
      bottom > list.scrollTop + list.clientHeight - 40
    )
      list.scrollTo({ top: listTarget(list, li), behavior: smooth ? 'smooth' : 'instant' });
  }

  function measureList() {
    const list = nav;
    const last = list?.querySelector<HTMLElement>('section:last-child');
    moreScenes =
      !!list &&
      !!last &&
      last.offsetTop + last.offsetHeight > list.scrollTop + list.clientHeight + 4;
  }

  $effect(() => {
    void [position.scene, position.beat, chapters];
    untrack(() => {
      if (!chapters.length) return;
      const smooth = listed;
      listed = true;
      if (fromList) {
        fromList = false;
        void tick().then(measureList);
        return;
      }
      void tick().then(() => {
        followList(smooth);
        measureList();
      });
    });
  });

  // The pane resized: whether there is more below than the list shows (its fading foot).
  $effect(() => {
    void [mainHeight, sized.pane];
    void tick().then(measureList);
  });

  function refOf(p: Position): BeatRef {
    const scene = current.outline.scenes[p.scene]!;
    return { scene: scene.id, beat: scene.beats[p.beat]! };
  }

  /**
   * The scene, at a beat, that the mouse points at in the list, shown in Next's frame while it does,
   * as the share link's contents preview it: a scene at its last beat, a beat's dot at that beat.
   * The frame goes back to Next as the pointer leaves the list, or rests where no scene is (a
   * chapter's heading, the ground under the last row), or once a row is clicked. It shows a row
   * once the pointer rests on it (PEEK_REST), so one crossing the list to a row further down
   * flashes none of those it passes. It swaps in at once: a fade dims a white slide toward the
   * dark ground, a flicker.
   */
  let peek = $state<Position | null>(null);
  let peekTimer = 0;
  const PEEK_REST = 120;
  function peekAt(to: Position | null) {
    window.clearTimeout(peekTimer);
    if (to ? peek && same(to, peek) : !peek) return;
    peek = to;
    next?.go(to ?? step(current.outline, position, 1), false);
  }
  /**
   * Where the pointer was at the last move, until it moves from there: no preview meanwhile. The
   * browser says the pointer is over something new when only what is under it changed (a step
   * takes a row's dots away, Now plays on), and a preview would come back over Next unasked. Each
   * pointer event over the list says where it is, `pointerover` before `pointermove`.
   */
  let restingAt: { x: number; y: number } | null = null;
  let pointerAt = { x: -1, y: -1 };
  /**
   * What the pointer is over in the list, a scene or a step's dot, as the list's own pointer events
   * say: no move writes it, however many come while the pointer rests. Moved, it is previewed.
   */
  let hovered: Position | null = null;
  const pointerMoved = (event: PointerEvent) => {
    pointerAt = { x: event.clientX, y: event.clientY };
    if (!restingAt || (restingAt.x === pointerAt.x && restingAt.y === pointerAt.y)) return;
    restingAt = null;
    peekSoon(hovered);
  };
  /** The pointer is over `to` (null: over no scene): previewed once it rests, unless after a move. */
  function hover(to: Position | null, rest = PEEK_REST) {
    hovered = to;
    if (!restingAt) peekSoon(to, rest);
  }
  /** The frame to show `to`, once the pointer has rested there. */
  function peekSoon(to: Position | null, rest = PEEK_REST) {
    window.clearTimeout(peekTimer);
    if (to ? peek && same(to, peek) : !peek) return;
    peekTimer = window.setTimeout(() => peekAt(to), rest);
  }
  /** The step a dot points at, of its scene's; none for a whole scene. */
  const peekStep = $derived.by(() => {
    const of = peek ? (outline.scenes[peek.scene]?.beats.length ?? 0) : 0;
    return peek && of > 1 && peek.beat < of - 1 ? { at: peek.beat + 1, of } : null;
  });
  /** A scene at its last beat: the whole slide, built up. */
  const whole = (scene: number): Position => ({
    scene,
    beat: Math.max(0, (current.outline.scenes[scene]?.beats.length ?? 1) - 1),
  });

  function show(to: Position, publish: boolean, keepBack = false) {
    if (!keepBack && to.scene !== position.scene) back = null;
    if (showing) markSeen(to);
    // Wherever the move came from (the keys, a clicker, the list, the audience's window, a push),
    // Next is what comes next again, whatever the pointer rests on, and a preview still waiting
    // doesn't come after it: it comes back once the pointer moves. Drawn once, below.
    window.clearTimeout(peekTimer);
    peek = null;
    restingAt = { ...pointerAt };
    position = to;
    current.go(to);
    const after = step(current.outline, to, 1);
    atEnd = same(after, to);
    next.go(after, false);
    const hash = formatHash(current.outline, to);
    showHash(hash);
    if (publish) sync.publish(refOf(to));
    if (showing) report(refOf(to));
  }

  /**
   * The server hears where the presenter is, so the room's phones follow: every move while
   * presenting, a heartbeat, and as the window's stream comes back. Presenting never waits for it:
   * a failed report is ignored, and the next one puts it right.
   */
  let reported = false;
  let lastReport: Promise<unknown> = Promise.resolve();
  /** The end on its way: no move is reported after it, which would open the session again. */
  let ending: Promise<void> | undefined;
  function report(at: BeatRef) {
    if (ending || !config.live) return;
    reported = true;
    lastReport = post(config.live, at);
  }

  /**
   * Presenting has stopped: everything open on the phones closes. As JSON, the way every report goes,
   * never a beacon: a beacon's text is a form's to the server, and Safari and Firefox send it from
   * this page (no referrer) with its origin as `null`, which the server takes for another site's.
   * After the last move's report, which landing after the end would open the session again; for half
   * a second at most, since the page is leaving. Ended again meanwhile, as by Esc twice, it waits
   * for the same end, rather than leave before it goes.
   */
  function reportEnd(): Promise<void> {
    const live = config.live;
    if (ending || !live || !reported) return ending ?? Promise.resolve();
    reported = false;
    ending = Promise.race([lastReport, new Promise((resolve) => setTimeout(resolve, 500))])
      .then(() => void post(live, { end: true }))
      .finally(() => (ending = undefined));
    return ending;
  }

  /** A report, as JSON; one that fails is ignored. It outlasts the page, which may be leaving. */
  function post(url: string, body: unknown): Promise<unknown> {
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => undefined);
  }

  $effect(() => {
    if (!showing || !config.live) return;
    untrack(() => report(refOf(position)));
    const heartbeat = window.setInterval(() => report(refOf(position)), 20_000);
    return () => window.clearInterval(heartbeat);
  });

  /**
   * Start a new session, so a rehearsal's or the last class's answers don't show: its counts from
   * zero, and the phones may answer again. The one control for it: a session also starts by itself
   * after an hour away. The first click asks, the second within a few seconds starts it. The
   * downloads keep every answer all the same.
   */
  let confirming = $state(false);
  let startingSession = $state(false);
  let confirmTimer = 0;
  function newSession() {
    if (!config.live || startingSession) return;
    window.clearTimeout(confirmTimer);
    if (!confirming) {
      confirming = true;
      confirmTimer = window.setTimeout(() => (confirming = false), 4000);
      return;
    }
    confirming = false;
    startingSession = true;
    fetch(config.live, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ restart: true }),
    })
      .catch(() => undefined)
      .finally(() => (startingSession = false));
  }

  function move({ by, delta }: Move) {
    const to = (by === 'beat' ? step : sceneStep)(current.outline, position, delta);
    // A step forward finishes what plays, as in the room's window (Player.step). On the last beat,
    // which has no move to carry it there, the room hears it by itself.
    if (by === 'beat' && delta === 1 && same(to, position)) {
      current.stage.finish();
      sync.finish();
    }
    show(to, true);
  }

  /** A click in the list: from another scene, Back then returns to where the presenter was. */
  function jump(scene: number, beat: number) {
    const to = { scene, beat };
    // Picked where it is: the frame is Next again, as show() makes it for any other.
    if (same(to, position)) return peekAt(null);
    const away = scene !== position.scene;
    const from = formatHash(current.outline, position);
    fromList = away;
    show(to, true, true);
    if (!away) return;
    if (backTo?.scene === scene) back = null;
    else back ??= from;
  }

  function goBack() {
    const to = backTo;
    back = null;
    if (to) show(to, true, true);
  }

  function ownKey(what: PresenterKey) {
    if (what === 'pause') pauseTimer();
    else if (what === 'larger' || what === 'smaller')
      relayout({ notes: noteSize(layout.notes, what === 'larger' ? 1 : -1) });
    else if (what === 'notes-down' || what === 'notes-up')
      scrollNotes(what === 'notes-down' ? 1 : -1);
    else if (what === 'animations') toggleAnimate();
    else if (what === 'keys') keysEl?.togglePopover();
    else goBack();
  }

  /** A mouse click leaves no focus ring behind; Enter keeps the focus where it is. */
  const blurred = (event: MouseEvent) => {
    if (event.detail > 0) (event.currentTarget as HTMLElement).blur();
  };

  /**
   * A scene's dots (BeatStrip), to the mouse: the one pointed at previewed in Next's frame, the
   * scene's whole again once the pointer leaves them, and a click's focus let go, as the list's.
   */
  const peeking =
    (scene: number): Attachment<HTMLElement> =>
    (strip) => {
      const dot = (target: EventTarget | null) =>
        target instanceof Element ? target.closest<HTMLElement>('[data-beat]') : null;
      const over = (event: PointerEvent) => {
        pointerMoved(event);
        const at = dot(event.target);
        if (event.pointerType === 'mouse' && at) hover({ scene, beat: Number(at.dataset.beat) });
      };
      const out = (event: PointerEvent) => {
        pointerMoved(event);
        if (event.pointerType === 'mouse' && dot(event.target) && !dot(event.relatedTarget))
          hover(whole(scene));
      };
      const click = (event: MouseEvent) => {
        if (event.detail > 0) dot(event.target)?.blur();
      };
      strip.addEventListener('pointerover', over);
      strip.addEventListener('pointerout', out);
      strip.addEventListener('click', click);
      return () => {
        strip.removeEventListener('pointerover', over);
        strip.removeEventListener('pointerout', out);
        strip.removeEventListener('click', click);
      };
    };

  async function present() {
    if (showing) return;
    audience = await openAudience(projectorUrl(config, formatHash(current.outline, position)));
    timer = started(timer, (now = Date.now()));
  }

  /**
   * Stopped, by the second click or Esc: until the page has gone home, the button stays, disabled,
   * saying so, rather than turning back into Present for the moment the audience is closed. A
   * presenter with no home to go to (a shared link's) stays, so its button turns back.
   */
  let stopped = $state(false);

  function end() {
    stopped = Boolean(config.home);
    stopping.cancel();
    sync.end();
    audience?.close();
    audience = null;
    audienceOpen = false;
    goHome();
  }

  /** Presenting has stopped: back to the deck's page in the app, at this beat. */
  async function goHome() {
    await reportEnd();
    if (config.home) location.replace(`${config.home}${location.hash}`);
  }

  // A closed audience window stops presenting too, unless it was only reloading.
  let wasShowing = false;
  $effect(() => {
    if (showing) {
      wasShowing = true;
      return;
    }
    if (!wasShowing) return;
    const leave = window.setTimeout(goHome, 2000);
    return () => window.clearTimeout(leave);
  });

  function fullscreen() {
    // Capability delegation: this key press lets the audience window go fullscreen.
    audience?.postMessage(actionMessage('fullscreen'), {
      targetOrigin: location.origin,
      delegate: 'fullscreen',
    } as WindowPostMessageOptions);
  }

  onMount(() => {
    const a = letterbox(currentBox, 'start');
    const b = letterbox(nextBox, 'start');
    // Now plays what the room plays, silent: the room's window alone is heard.
    silenceWindow();
    current = new Player(a.stage, config.manifest, {
      presenting: true,
      still: !animate,
      mountAhead: false,
      skeleton: true,
    });
    next = new Player(b.stage, config.manifest, {
      presenting: true,
      still: true,
      mountAhead: true,
      skeleton: true,
    });
    outline = current.outline;
    chapters = current.manifest.chapters;
    title = config.manifest.title;
    const onMessage = (event: MessageEvent) => {
      const introduced = audienceIn(event);
      if (introduced && !introduced.closed) audience = introduced;
    };
    window.addEventListener('message', onMessage);
    sync = joinWindows(config.deck, 'presenter', {
      current: () => refOf(position),
      // Esc in the audience.
      onEnd: goHome,
      onAudience: (open) => {
        audienceOpen = open;
        if (open) timer = started(timer, (now = Date.now()));
      },
      onRefused: () => (fullscreenRefused = true),
      // A step forward on the last beat in the room's window: Now finishes what plays there too.
      onFinish: () => current.stage.finish(),
      animating: () => animate,
      running: () => current.stage.running(),
      onState: (ref, pickUp) => {
        // A hidden scene too: the audience went to it.
        const to = parseHash(current.outline, `#${ref.scene}/${ref.beat}`);
        if (!to) return;
        show(to, false);
        // Reloaded mid-talk: what the room has running goes on here from as far in.
        if (pickUp) void current.stage.resume(pickUp.running, pickUp.since);
      },
    });
    // An audience already open, reloaded with this view, plays the animations as this one says.
    sync.animate(animate);
    // From the deck's page, which may be on a hidden scene: presenting begins at the next one that
    // shows. A window reloaded mid-way hears where the other one is (windows.ts).
    show(current.startOf(location.hash), false);

    const onKey = (event: KeyboardEvent) => {
      // Esc with the keys open closes them (the popover's own), and ends nothing.
      if (event.key === 'Escape' && keysEl?.matches(':popover-open')) return;
      const own = presenterKey(event);
      const forNotes =
        own === 'larger' || own === 'smaller' || own === 'notes-down' || own === 'notes-up';
      if (own && (own === 'back' ? backTo : !forNotes || hasNotes)) {
        event.preventDefault();
        ownKey(own);
        return;
      }
      const what = action(event);
      const how = what && moveOf(what);
      if (how) {
        // The speaker moving on: the list follows again, even just after a scroll of it.
        heldUntil = 0;
        event.preventDefault();
        move(how);
      } else if (what === 'present') present();
      else if (what === 'end') end();
      else if (what === 'fullscreen') fullscreen();
    };
    window.addEventListener('keydown', onKey);
    const closed = window.setInterval(() => {
      if (audience?.closed) audience = null;
      now = Date.now();
    }, 500);
    // Back from a lost connection, as after a release restarted the server, which forgot where the
    // presenter is: it hears at once, rather than at the next heartbeat, so the phones' poll opens
    // again within seconds.
    const unlisten =
      config.live && config.events
        ? listen(
            config.events,
            'notes',
            (data) => (notes = JSON.parse(data)),
            () => {
              if (showing) report(refOf(position));
            },
          )
        : undefined;
    const stop = follow(
      config,
      () => [current, next],
      () => {
        outline = current.outline;
        chapters = current.manifest.chapters;
        title = current.manifest.title;
        // The players carried the place across the push, by scene: this window follows them, so
        // the count, the list, the notes and where the phones are told the presenter is match the
        // stage, and the next arrow steps from there.
        show(current.position ?? firstShown(current.outline), false);
      },
    );
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('message', onMessage);
      window.clearInterval(closed);
      window.clearTimeout(confirmTimer);
      window.clearTimeout(peekTimer);
      stopping.cancel();
      resetting.cancel();
      stop();
      unlisten?.();
      sync.close();
      current.destroy();
      next.destroy();
    };
  });

  function sceneIndex(chapter: number, scene: number): number {
    let n = 0;
    for (let c = 0; c < chapter; c++) n += chapters[c]!.scenes.length;
    return n + scene;
  }

  const wallFormat = { hour: 'numeric', minute: '2-digit' } as const;
  const wall = $derived(new Date(now).toLocaleTimeString([], wallFormat));
  /** The clock's widest readings, two-digit hours either side of noon, for its cell's width. */
  const wallWidest = [10, 22].map((hour) =>
    new Date(2026, 0, 1, hour, 0).toLocaleTimeString([], wallFormat),
  );

  /**
   * The view's keys, in a popover from the keyboard button or ?, rather than a line under the
   * view: read once, then known, so the height goes to the notes. As a menu's rows, and as most
   * apps' key lists have them: what it does, then its keys at the right, in groups by what they
   * work on; keys that do the same joined by "or", keys held together by "+". Those of the moment
   * only: the notes' with notes, fullscreen's with an audience to take it.
   */
  let keysEl = $state<HTMLElement>();
  /** Its rows are there only while it is open: closed, their tooltips go with them. */
  let keysOpen = $state(false);
  let keysButton = $state<HTMLElement>();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  /**
   * Each row: what it does, its keys (alternatives, each the keys held together), and what it
   * does said whole, in the row's tooltip.
   */
  type KeyRow = [string, string[][], string];
  const keyGroups = $derived<{ name: string; rows: KeyRow[] }[]>([
    {
      name: 'Moving',
      rows: [
        [
          'Next',
          [['→'], ['Space']],
          'The next step of this scene, or the next scene after its last.',
        ],
        ['Previous', [['←']], 'The step before, or the end of the scene before.'],
        ['Next scene', [['↓']], "The start of the next scene, past this one's steps."],
        ['Previous scene', [['↑']], 'The start of the scene before.'],
        // The key a Mac labels delete.
        [
          backTo ? `Back to ${backTo.scene + 1}` : 'Back after a jump',
          [[mac ? 'Delete' : 'Backspace']],
          'After you click another scene in the list, back to where you were.',
        ],
      ],
    },
    {
      name: 'Timer and audience',
      rows: [
        [
          'Pause or resume the timer',
          [['P']],
          'The elapsed time stops, and runs on from there. Paused before Present, it waits.',
        ],
        [
          'Animations on or off',
          [['A']],
          "Whether the slides' animations play, in the room and on Now, or each step shows at once.",
        ],
        ...(audience && !fullscreenRefused
          ? ([
              [
                'Fullscreen on or off',
                [['F']],
                "The audience's window fills its screen, or goes back to a window.",
              ],
            ] as KeyRow[])
          : []),
        showing
          ? [
              'Stop presenting',
              [['Esc']],
              "Closes the audience's window and goes back to the deck's page.",
            ]
          : [
              'Present',
              [[mac ? '⌘' : 'Ctrl', 'Enter']],
              "Opens the audience's window and starts the timer.",
            ],
      ],
    },
    ...(hasNotes
      ? [
          {
            name: 'Notes',
            rows: [
              ['Larger', [['+']], 'The notes a size larger.'],
              ['Smaller', [['−']], 'The notes a size smaller.'],
              ['Scroll down', [['Shift', '↓']], 'The notes a paragraph on; the slides stay.'],
              ['Scroll up', [['Shift', '↑']], 'The notes a paragraph back; the slides stay.'],
            ] as KeyRow[],
          },
        ]
      : []),
  ]);
  /** Where the audience won't take F (Safari, Firefox): a click in it is the way. */
  const fullscreenByClick = $derived(showing && !(audience && !fullscreenRefused));
  /** Opened, under its button, its right edge on the button's, grown out of it. */
  function placeKeys(event: ToggleEvent) {
    if (event.newState !== 'open' || !keysEl || !keysButton) return;
    const b = keysButton.getBoundingClientRect();
    keysEl.style.top = `${b.bottom + 8}px`;
    keysEl.style.right = `${Math.max(12, innerWidth - b.right)}px`;
    grow(keysEl, keysEl.getBoundingClientRect(), b);
  }
</script>

<!-- The chrome's parts are each marked .tobos-chrome on-ink: tobos.ai's tokens and classes, turned
     over for the dark ground, reach inside them (chrome-style.ts). None of them holds a slide, so a
     deck's scenes inherit none of it. -->
<div
  class="presenter"
  class:dragging-left={dragging === 'left'}
  class:dragging-slide={dragging === 'slide'}
  class:dragging-next={dragging === 'next'}
>
  <!-- Three columns: where the talk is, the time in the middle, the buttons at the right. The
       sides share what is left equally, so the time stays put whatever either side holds. -->
  <header class="tobos-chrome on-ink">
    <div class="where">
      <strong>{title}</strong>
      <span class="meta at" {@attach tooltip({ text: `Scene ${at} of ${total}` })}
        >{at} / {total}</span
      >
      {#if (showing || answered) && config.live && hasActivities}
        <span class="meta">{room}</span>
      {/if}
    </div>
    <!-- One quiet row, as a presenter's view has it: the time since Present, its pause and reset,
         and past a hairline the time of day. No captions: each reading is named by its tooltip.
         Up here, so Next has the right column to itself, level with Now. -->
    <div class="time" class:paused={timer.paused}>
      <span
        class="elapsed"
        role="timer"
        aria-label="Elapsed"
        {@attach tooltip({ kind: 'name', text: 'Elapsed time' })}>{duration(elapsed)}</span
      >
      <span class="ctls">
        <!-- Paused, the way on fills with white: the one to press. -->
        <button
          class="btn btn-icon"
          class:btn-ghost={!timer.paused}
          class:btn-primary={timer.paused}
          {@attach tooltip({
            kind: 'name',
            text: timer.paused ? 'Resume the timer' : 'Pause the timer',
            shortcut: 'P',
          })}
          aria-label={timer.paused ? 'Resume the timer' : 'Pause the timer'}
          onclick={(event) => {
            pauseTimer();
            blurred(event);
          }}
          >{#if timer.paused}<Play
              size={16}
              strokeWidth={1.5}
              fill="currentColor"
              aria-hidden="true"
            />{:else}<Pause
              size={16}
              strokeWidth={1.5}
              fill="currentColor"
              aria-hidden="true"
            />{/if}</button
        >
        <button
          class="btn btn-icon"
          class:btn-ghost={!resetting.armed}
          class:btn-primary={resetting.armed}
          {@attach tooltip({ kind: 'name', text: 'Reset the timer to 0:00' })}
          aria-label={resetting.armed ? 'Click again to reset the timer' : 'Reset the timer'}
          onclick={(event) => {
            resetting.press(() => (timer = reset(timer, (now = Date.now()))));
            blurred(event);
          }}
          ><!-- At 2, as heavy to the eye as the filled bars of pause beside it. --><RotateCcw
            size={16}
            strokeWidth={2}
            aria-hidden="true"
          /></button
        >
      </span>
      <span class="time-sep" aria-hidden="true"></span>
      <!-- The clock, or for the moment the reset asks again, what to do: one cell as wide as the
           widest of them, the clock's widest hours included, so the time doesn't move when it
           asks, nor at 10:00. Paused needs no word here: the digits dim and the way on fills with
           white. -->
      <span class="swap clock-cell" {@attach tooltip({ kind: 'name', text: 'Time of day' })}
        ><span class="clock" class:gone={resetting.armed}>{wall}</span
        >{#each wallWidest as widest, i (i)}<span class="clock gone" aria-hidden="true"
            >{widest}</span
          >{/each}<span class="flag" class:gone={!resetting.armed}>Click again to reset</span></span
      >
    </div>
    <div class="acts">
      <button
        class="btn btn-ghost btn-icon"
        popovertarget="presenter-keys"
        aria-label="Keyboard shortcuts"
        bind:this={keysButton}
        {@attach tooltip({ kind: 'name', text: 'Keyboard shortcuts', shortcut: '?' })}
        onclick={blurred}><Keyboard size={16} strokeWidth={1.5} aria-hidden="true" /></button
      >
      <div
        id="presenter-keys"
        class="keys"
        popover
        bind:this={keysEl}
        onbeforetoggle={(event) => (keysOpen = event.newState === 'open')}
        ontoggle={placeKeys}
      >
        <!-- Its own key at the right of its title, as each row's are. -->
        <p class="keys-head">Keyboard shortcuts<kbd class="kbd">?</kbd></p>
        {#each keysOpen ? keyGroups : [] as group (group.name)}
          <p class="keys-group">{group.name}</p>
          <div role="list">
            {#each group.rows as [what, keys, why] (what)}
              <div
                class="keys-row"
                role="listitem"
                {@attach tooltip({ text: why, placement: 'left', outside: '.keys' })}
              >
                {what}<span class="keys-of"
                  >{#each keys as held, i (i)}{#if i}<span class="keys-join">or</span
                      >{/if}{#each held as key, j (j)}{#if j}<span class="keys-join">+</span
                        >{/if}<kbd class="kbd">{key}</kbd>{/each}{/each}</span
                >
              </div>
            {/each}
          </div>
        {/each}
        {#if fullscreenByClick}
          <p class="keys-note">For fullscreen, click the audience's window.</p>
        {/if}
      </div>
      {#if answered && config.live && hasActivities}
        <!-- Asking again, a button fills with white, the one to press: the label says what the next
           click does. -->
        <button
          class="btn"
          class:btn-primary={confirming}
          disabled={startingSession}
          onclick={newSession}>{confirming ? 'Click again to start it' : 'New session'}</button
        >
      {/if}
      {#if showing || stopped}
        <!-- Quiet, and a click asks once more: ending the talk is the one thing here not to hit by
           accident. Esc ends it at once. Ended, it stays, disabled, until the page has gone. -->
        <button
          class="btn stop"
          class:btn-primary={stopping.armed}
          disabled={stopped}
          onclick={(event) => {
            stopping.press(end);
            blurred(event);
          }}
        >
          <Square size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
          <!-- Every label in one cell, the others hidden: as wide as the longest, so it doesn't move. -->
          <span class="swap"
            ><span class:gone={stopped || stopping.armed}>Stop presenting</span><span
              class:gone={stopped || !stopping.armed}>Click again to stop</span
            ><span class:gone={!stopped}>Stopping…</span></span
          >
        </button>
      {:else}
        <button class="btn btn-primary" onclick={present}>
          <Play size={12} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />Present
        </button>
      {/if}
    </div>
  </header>
  <main bind:this={mainEl} bind:clientWidth={mainWidth} bind:clientHeight={mainHeight}>
    <section class="left" style:width="{sized.left}px">
      <div class="pane" style:height="{sized.pane}px">
        <div class="tobos-chrome on-ink now-label" bind:offsetHeight={nowLabel}>
          <span class="cap"
            >Now{#if hiddenHere}<span class="tag"
                ><EyeOff size={12} strokeWidth={1.5} aria-hidden="true" />Hidden</span
              >{/if}</span
          >
          <!-- The animations, the room's and Now's: at the right of the caption over what the room
               sees, as the notes' sizes are over the notes. Off, Now itself shows it, and the
               button's mark is crossed out. -->
          <span class="spacer"></span>
          <button
            class="btn btn-ghost btn-icon"
            aria-pressed={animate}
            aria-label="Animations"
            {@attach tooltip({
              kind: 'name',
              text: `Turn the animations ${animate ? 'off' : 'on'}, in the room and here`,
              shortcut: 'A',
            })}
            onclick={(event) => {
              toggleAnimate();
              blurred(event);
            }}
            >{#if animate}<Sparkles
                size={16}
                strokeWidth={1.5}
                aria-hidden="true"
              />{:else}<SparklesOff size={16} strokeWidth={1.5} aria-hidden="true" />{/if}</button
          >
        </div>
        <!-- Showing a hidden scene, the audience sees what is off the plan: Now is framed, and its
             caption says so. -->
        <div class="box now" class:off={hiddenHere} bind:this={currentBox}></div>
      </div>
      {#if hasNotes}
        <!-- A window splitter, as WAI-ARIA has it: a separator that takes the focus and moves. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="tobos-chrome on-ink gutter across for-slide"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Slide and notes: drag, or ↑ ↓, to resize; double-click to reset"
          aria-valuenow={Math.round((sized.pane / mainHeight) * 100) || 0}
          tabindex="0"
          {@attach tooltip({ text: 'Drag to resize, double-click to reset' })}
          onpointerdown={(event) => drag('slide', event)}
          ondblclick={fitAgain}
          onkeydown={(event) => nudge('slide', event)}
        ></div>
        <div class="tobos-chrome on-ink notes-col">
          <div class="notes-head">
            <span class="cap">Notes</span>
            <span class="spacer"></span>
            {#if notesBelow}
              <span class="more-cue"
                >▼ {notesBelow > 1 ? `${notesBelow} more` : 'more'} · Shift ↓</span
              >
            {/if}
            <button
              class="btn btn-ghost btn-icon"
              {@attach tooltip({ kind: 'name', text: 'Smaller notes', shortcut: '−' })}
              aria-label="Smaller notes"
              disabled={layout.notes <= NOTE_SIZES[0]!}
              onclick={(event) => {
                ownKey('smaller');
                blurred(event);
              }}><AArrowDown size={16} strokeWidth={1.5} aria-hidden="true" /></button
            >
            <button
              class="btn btn-ghost btn-icon"
              {@attach tooltip({ kind: 'name', text: 'Larger notes', shortcut: '+' })}
              aria-label="Larger notes"
              disabled={layout.notes >= NOTE_SIZES.at(-1)!}
              onclick={(event) => {
                ownKey('larger');
                blurred(event);
              }}><AArrowUp size={16} strokeWidth={1.5} aria-hidden="true" /></button
            >
          </div>
          <!-- The notes of this scene, as written on the deck's page: the speaker's notes. -->
          <div
            class="notes"
            class:more={notesBelow > 0}
            class:above={notesAbove}
            style:font-size="{layout.notes}px"
            aria-label="Speaker notes"
            bind:this={notesEl}
            onscroll={measureNotes}
          >
            {#each notesHere as note, i (i)}<p>{note}</p>{:else}<p class="none">
                No notes for this scene.
              </p>{/each}
          </div>
        </div>
      {/if}
    </section>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="tobos-chrome on-ink gutter along"
      role="separator"
      aria-orientation="vertical"
      aria-label="Columns: drag, or ← →, to resize; double-click to reset"
      aria-valuenow={Math.round(((sized.left + GUTTER / 2) / mainWidth) * 100) || 0}
      tabindex="0"
      {@attach tooltip({ text: 'Drag to resize, double-click to reset' })}
      onpointerdown={(event) => drag('left', event)}
      ondblclick={fitAgain}
      onkeydown={(event) => nudge('left', event)}
    ></div>
    <aside>
      <div class="tobos-chrome on-ink next-head" bind:offsetHeight={nextHead}>
        <!-- A scene pointed at in the list: a tag after its title says the frame shows it, not
             what comes next, as Now's caption flags its own; a step's dot, which step. The title
             gives way first, cut with …, the step and the tag never. -->
        {#if peek}
          <span class="cap peek-cap"
            ><span class="peek-title">{peek.scene + 1} · {scenes[peek.scene]?.title ?? ''}</span
            >{#if peekStep}<span class="peek-step">· step {peekStep.at} of {peekStep.of}</span
              >{/if}<span class="tag">Preview</span></span
          >
        {:else}
          <span class="cap">{atEnd ? 'Next: the end of the deck' : 'Next'}</span>
        {/if}
        <span class="spacer"></span>
        {#if backTo}
          <button
            class="btn"
            {@attach tooltip({
              text: `Back to ${backTo.scene + 1} · ${scenes[backTo.scene]?.title ?? ''}`,
              shortcut: '⌫',
            })}
            onclick={goBack}
            ><Undo2 size={16} strokeWidth={1.5} aria-hidden="true" />Back to {backTo.scene +
              1}</button
          >
        {/if}
      </div>
      <!-- Showing a scene pointed at, the frame is ringed with a dashed line, on the ground outside
           it: a stand-in, not what comes next. -->
      <div class="next-frame" class:peeking={peek} style:max-width="{sized.next}px">
        <div class="box next" class:end={atEnd && !peek} bind:this={nextBox}></div>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="tobos-chrome on-ink gutter across for-next"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Next and scenes: drag, or ↑ ↓, to resize; double-click to reset"
        aria-valuenow={Math.round((nextAt / mainHeight) * 100) || 0}
        tabindex="0"
        {@attach tooltip({ text: 'Drag to resize, double-click to reset' })}
        onpointerdown={(event) => drag('next', event)}
        ondblclick={fitAgain}
        onkeydown={(event) => nudge('next', event)}
      ></div>
      <nav
        class="tobos-chrome on-ink"
        aria-label="Scenes"
        class:more={moreScenes}
        bind:this={nav}
        onscroll={measureList}
        onwheel={() => (heldUntil = Date.now() + 4000)}
        onpointerleave={() => {
          hovered = null;
          peekAt(null);
        }}
        onpointermove={pointerMoved}
        onpointerover={(event) => {
          // Over no scene: Next again, after a moment, so crossing a heading from one scene to
          // another doesn't flash it.
          pointerMoved(event);
          if (event.pointerType !== 'mouse' || (event.target as Element).closest('li')) return;
          hover(null, 150);
        }}
      >
        {#each chapters as chapter, c (chapter.id)}
          <!-- Each chapter's heading stays at the top while its scenes scroll, until the next one's
               pushes it out. A deck with no chapters has its scenes in one with no title: no
               heading. -->
          <section class:here={chapterHere === c}>
            {#if chapter.title}<h3>{chapter.title}</h3>{/if}
            <ol>
              {#each chapter.scenes as scene, s (scene.id)}
                {@const index = sceneIndex(c, s)}
                <!-- A hidden scene is listed, dimmed: presenting steps over it, a click shows it. -->
                <li
                  class:current={index === position.scene}
                  class:hidden={scene.hidden}
                  class:done={index !== position.scene && seen.has(scene.id)}
                  class:peeked={peek?.scene === index}
                  aria-current={index === position.scene ? 'step' : undefined}
                  onpointerover={(event) => {
                    pointerMoved(event);
                    // The row, but not a step's dot on it, which previews its own step (peeking):
                    // entering straight onto a dot, the row's turn would come after the dot's.
                    if (
                      event.pointerType === 'mouse' &&
                      !(event.target as Element).closest('[data-beat]')
                    )
                      hover(whole(index));
                  }}
                >
                  <!-- The row is the button, its ::after the whole row: the pointer rests on it, and
                       its title, cut after two lines, shows whole over itself (data-cut). -->
                  <button
                    class="scene"
                    onclick={(event) => {
                      jump(index, 0);
                      // Clicked, the row is seen: moved within it, the pointer previews nothing.
                      if (event.detail > 0) hovered = null;
                      blurred(event);
                    }}
                    {@attach tooltip({ kind: 'reveal', text: scene.title })}
                    ><span class="count" style:min-width="{digits}ch">{index + 1}</span><span
                      class="scene-title"
                      data-cut>{scene.title}</span
                    >{#if scene.hidden}<EyeOff
                        size={12}
                        strokeWidth={1.5}
                        class="eye"
                        aria-label="hidden"
                      />{/if}</button
                  >
                  <!-- Its steps, the deck page's and the share link's dots (BeatStrip): the one on
                       stage the dot in ink, the one pointed at showing its number over its
                       neighbours. Pointing at one previews that step in Next's frame, a click goes
                       there. Every step, not a page of them: the presenter goes to any. Shown on the
                       scene on stage and the one pointed at; none for a single step. -->
                  {#if scene.beats.length > 1}
                    <span class="beats" {@attach peeking(index)}>
                      <BeatStrip
                        beats={scene.beats}
                        on={index === position.scene}
                        current={index === position.scene
                          ? (scene.beats[position.beat] ?? null)
                          : null}
                        title={() => ''}
                        label={(_, b) => `Step ${b + 1}`}
                        show={(beat) => jump(index, scene.beats.indexOf(beat))}
                        summary="{scene.beats.length} steps"
                        perPage={scene.beats.length}
                      />
                    </span>
                  {/if}
                </li>
              {/each}
            </ol>
          </section>
        {/each}
      </nav>
    </aside>
  </main>
</div>

<style>
  /* Dark, so the slides are what you look at: tobos.ai's look turned over (.on-ink), and its faces.
     The ground is written out here, as the tokens are set only on the chrome's parts
     (chrome-style.ts), never round a slide. */
  .presenter {
    position: fixed;
    inset: 0;
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 12px;
    /* None at the foot: the notes and the scenes run to the screen's edge, as they scroll. */
    padding: 12px 20px 0;
    box-sizing: border-box;
    background: #121a2c;
    color: #fff;
    font:
      400 14px/1.4 'Tobos Sans',
      system-ui,
      sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .dragging-left,
  .dragging-left :global(*) {
    cursor: col-resize !important;
    user-select: none;
  }
  .dragging-slide,
  .dragging-slide :global(*),
  .dragging-next,
  .dragging-next :global(*) {
    cursor: row-resize !important;
    user-select: none;
  }
  header {
    display: grid;
    /* The buttons' column never narrower than the buttons, so on a narrow screen they never run
       over the time: the title's gives way first, and is cut short. */
    grid-template-columns: minmax(0, 1fr) auto minmax(max-content, 1fr);
    align-items: center;
    gap: var(--s6);
    padding-bottom: var(--s3);
    border-bottom: 1px solid var(--line);
  }
  .where,
  .acts {
    display: flex;
    align-items: center;
    gap: var(--s6);
    min-width: 0;
  }
  .acts {
    justify-content: flex-end;
  }
  /* On one line, cut short with … rather than run into the time. */
  header strong {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 600 var(--text-heading) / 1.35 var(--sans);
    letter-spacing: var(--track-title);
  }
  /* Where the talk is and who is in the room: numbers, in the sans, each the same width. */
  .meta {
    flex: none;
    color: var(--ink-2);
    font: 400 var(--text-ui) / 1 var(--sans);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .at {
    color: var(--ink);
  }
  /* Who is in the room gives way after the title, cut with …; on the narrowest window, what is
     left is clipped at its column, so it never runs into the time. */
  .where {
    overflow: hidden;
  }
  .where .meta:not(.at) {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spacer {
    flex: 1;
  }
  /* Stop: as wide as what it says when it asks, so it doesn't jump. */
  .swap {
    display: grid;
  }
  .swap > span {
    grid-area: 1 / 1;
  }
  .swap > .gone {
    visibility: hidden;
  }
  main {
    display: flex;
    min-height: 0;
    min-width: 0;
  }
  .left,
  aside,
  .pane,
  .notes-col {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .left,
  .pane {
    flex: none;
  }
  aside,
  .notes-col {
    flex: 1;
  }
  .now-label {
    flex: none;
    margin-bottom: var(--s2);
    white-space: nowrap;
  }
  /* A block, so the Now caption's row is as tall as Next's beside it; in a narrow column, cut
     short rather than run under the switch. */
  .now-label .cap {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* What the caption over Now flags (hidden, no animations), each a tag beside it. */
  .now-label .tag {
    margin-left: var(--s2);
    vertical-align: middle;
  }
  /* What a caption says when a button asks again is in ink. */
  .flag {
    color: var(--ink);
  }
  /* A letterbox: the slides sit on the ground, under their labels, not in black bars. The tokens
     stop above them, so their values are written out: the ground's line, its ink-2. */
  .box {
    box-sizing: border-box;
    background: transparent;
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  /* A hairline round each slide, so a dark one doesn't melt into the ground; round a hidden one, a
     frame twice as thick in the ground's ink-2. */
  .box :global(.tobos-stage::after) {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 2147483647;
    pointer-events: none;
    box-shadow: inset 0 0 0 calc(1px / var(--tobos-scale, 1)) rgba(255, 255, 255, 0.28);
  }
  .box.now.off :global(.tobos-stage::after) {
    box-shadow: inset 0 0 0 calc(2px / var(--tobos-scale, 1)) #a5adbf;
  }
  /* Room under it for its ring, in every state, so the divider below doesn't move. */
  .next-frame {
    position: relative;
    flex: none;
    width: 100%;
    /* --s2, as layout.ts counts it: outside the chrome, where the system's tokens don't reach. */
    margin-bottom: 8px;
  }
  .box.next {
    width: 100%;
    aspect-ratio: 16 / 9;
  }
  /* The ground's ink-2, written out, as the tokens stop above the slides (TOB-535). */
  /* 2px, so the frame alone says it from a lectern, without the caption read. */
  .next-frame.peeking::before {
    content: '';
    position: absolute;
    inset: -4px;
    border: 2px dashed #a5adbf;
    pointer-events: none;
  }
  /* The scene previewed is named as its row is, at the rows' size, the title in ink: read from a
     lectern. */
  .peek-cap {
    display: flex;
    align-items: center;
    gap: var(--s2);
    min-width: 0;
    color: var(--ink-2);
    font-size: var(--text-ui);
  }
  .peek-title {
    color: var(--ink);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A space from the title, as its own dot has, not the caption's gap. */
  .peek-step {
    flex: none;
    margin-left: calc(var(--s1) - var(--s2));
    white-space: nowrap;
  }
  .peek-cap .tag {
    flex: none;
  }
  /* The end of the deck: an empty frame where the next slide would be. */
  .box.next.end {
    border: 1px dashed rgba(255, 255, 255, 0.14);
  }
  .box.next.end :global(.tobos-stage) {
    visibility: hidden;
  }

  /* Dividers: drag to resize, double-click to reset; a grip in the middle says they move. */
  .gutter {
    flex: none;
    position: relative;
    z-index: 2;
    /* Clear, so it never covers the focus ring of a control beside it. */
    background: none;
  }
  .gutter:focus-visible {
    outline: var(--focus);
    outline-offset: var(--focus-offset);
  }
  .gutter.along {
    width: 18px;
    cursor: col-resize;
  }
  .gutter.across {
    height: 18px;
    cursor: row-resize;
  }
  .gutter::after,
  .gutter::before {
    content: '';
    position: absolute;
    transition: background-color var(--t-state) var(--ease);
  }
  .gutter::after {
    background: var(--line);
  }
  .gutter.along::after {
    left: 8px;
    width: 2px;
    top: 0;
    bottom: 0;
  }
  .gutter.across::after {
    top: 8px;
    height: 2px;
    left: 0;
    right: 0;
  }
  /* The grip, a pill. */
  .gutter::before {
    border-radius: var(--radius-pill);
    --corner: round;
    background: var(--ink-3);
  }
  .gutter.along::before {
    left: 6px;
    width: 6px;
    height: 28px;
    top: calc(50% - 14px);
  }
  .gutter.across::before {
    top: 6px;
    height: 6px;
    width: 28px;
    left: calc(50% - 14px);
  }
  .gutter:hover::after,
  .dragging-left .gutter.along::after,
  .dragging-slide .gutter.for-slide::after,
  .dragging-next .gutter.for-next::after,
  .gutter:hover::before,
  .dragging-left .gutter.along::before,
  .dragging-slide .gutter.for-slide::before,
  .dragging-next .gutter.for-next::before {
    background: var(--ink);
  }

  /* Notes */
  .now-label,
  .notes-head {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .more-cue {
    margin-right: var(--s3);
    color: var(--ink);
    font: 500 var(--text-label) / 1 var(--sans);
  }
  .notes {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    margin-top: var(--s2);
    padding-bottom: 1.2em;
    font-weight: 400;
    line-height: 1.5;
  }
  .notes p {
    margin: 0 0 0.6em;
    white-space: pre-line;
  }
  .notes p.none {
    color: var(--ink-2);
  }
  /* More below: the last lines fade, so a cut line doesn't read as the end; more above, the first. */
  .notes.more {
    mask-image: linear-gradient(to bottom, #000 calc(100% - 1.2em), transparent);
  }
  .notes.above {
    mask-image: linear-gradient(to bottom, transparent, #000 1.2em);
  }
  .notes.above.more {
    mask-image: linear-gradient(
      to bottom,
      transparent,
      #000 1.2em,
      #000 calc(100% - 1.2em),
      transparent
    );
  }

  /* Time: one row in the header's middle column, as tall as its buttons. */
  /* The two readings on one baseline, the buttons and the hairline centred between them. */
  .time {
    display: flex;
    align-items: baseline;
    gap: var(--s2);
  }
  .ctls {
    display: flex;
    flex: none;
    align-self: center;
  }
  /* Midway between the reset's glyph and the clock: the button's own padding is on its left. */
  .time-sep {
    flex: none;
    align-self: center;
    width: 1px;
    height: var(--s4);
    margin: 0 var(--s2) 0 0;
    background: var(--line);
  }
  /* The digits in the sans, each the same width, so the number doesn't shift as it counts; room
     for 1:00:00 kept from the start, as a lecture runs past the hour, the digits against the
     buttons. */
  .elapsed {
    min-width: 7ch;
    text-align: right;
    font: 500 var(--text-title) / var(--control) var(--sans);
    font-variant-numeric: tabular-nums;
  }
  /* Paused: the digits go to ink-3, below the clock's ink-2, and hold still: stopped, at a glance. */
  .time.paused .elapsed {
    color: var(--ink-3);
  }
  .clock-cell {
    align-items: center;
  }
  /* A step under the elapsed time, which is the reading that counts while presenting. */
  .clock {
    color: var(--ink-2);
    font: 400 var(--text-read) / 1 var(--sans);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .clock-cell .flag {
    font: 500 var(--text-label) / 1 var(--sans);
    white-space: nowrap;
  }

  /* Next, and the way back after a jump; as tall as the button, so it doesn't jump when it comes,
     and its slide starts level with Now's. */
  .next-head {
    display: flex;
    align-items: center;
    gap: var(--s3);
    min-width: 0;
    min-height: var(--control);
    margin-bottom: var(--s2);
  }

  /* The scenes */
  nav {
    position: relative;
    flex: 1;
    min-height: 150px;
    overflow: auto;
  }
  nav.more {
    mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent);
  }
  /* A chapter's heading, as the share link's contents have it: stuck at the top while its scenes
     scroll, its words in the middle of its padding, no line under it; the current chapter's
     white. The room between chapters is theirs, outside the heading. */
  h3 {
    position: sticky;
    top: 0;
    z-index: 2;
    margin: 0;
    padding: var(--s2) 0;
    background: rgb(var(--sh));
    color: var(--ink-3);
    font: 500 var(--text-small) / 1.4 var(--sans);
  }
  section + section {
    margin-top: var(--s2);
  }
  section.here h3 {
    color: var(--ink);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  /* A row's states, as the share link's contents have them: titles a little clear, whole under
     the pointer; the scene on stage whole, at 500, on the tint, with the brand's red at its edge:
     where the talk is, while presenting, is the one place outside the app label that red marks a
     position (VOICE.md). Under the pointer, a faint wash. */
  /* At the share link's contents' measures: 8px above and below, a control's height at least. */
  li {
    position: relative;
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    gap: var(--s2);
    min-height: var(--control);
    padding: var(--s2);
    border-left: 2px solid transparent;
    transition: background-color var(--t-state) var(--ease);
  }
  @media (hover: hover) {
    li:hover {
      background: color-mix(in srgb, var(--ink) 4%, transparent);
    }
  }
  li.current {
    border-left-color: var(--pop);
    background: var(--ink-soft);
  }
  li.current .scene-title {
    color: var(--ink);
    font-weight: 500;
  }
  /* The whole row is the scene's button; its beats sit above it. */
  .scene {
    all: unset;
    flex: 0 1 auto;
    display: flex;
    align-items: baseline;
    gap: var(--s2);
    min-width: 0;
    cursor: pointer;
  }
  .scene::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  /* Two lines at most, never cut short with … on the first. */
  .scene-title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: color-mix(in srgb, var(--ink) 70%, transparent);
    font: 400 var(--text-ui) / 1.35 var(--sans);
  }
  li:hover .scene-title,
  li:focus-within .scene-title {
    color: var(--ink);
  }
  li.done .scene-title {
    color: var(--ink-2);
  }
  /* Hidden, as the deck's page has it: the number kept, the title faded, a crossed-out eye after
     it; fainter than done, unless it is on stage. */
  li.hidden .scene-title {
    color: var(--ink-2);
  }
  li.hidden:not(.current) {
    opacity: 0.5;
  }
  .scene :global(.eye) {
    flex: none;
    align-self: center;
    color: var(--ink-2);
  }
  .count {
    display: inline-block;
    line-height: 1.35;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .scene:focus-visible {
    outline: var(--focus);
    outline-offset: var(--focus-offset);
  }
  /* A scene's steps (BeatStrip, turned over by .on-ink): above the row's button, on the scene on
     stage and the row pointed at or focused only. */
  .beats {
    position: relative;
    z-index: 1;
    display: flex;
    flex: none;
    align-self: center;
    margin-left: var(--s1);
  }
  li:not(.current, .peeked, :focus-within) .beats {
    visibility: hidden;
  }
  /* The keys: a menu's popover turned over for the dark ground, its edge a hairline, as the dark
     swallows its shadow; under its button, placed by placeKeys. Its rows as a menu's: the words,
     then the keys at the right. */
  .keys {
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    width: min(288px, calc(100vw - 24px));
    padding: var(--s3) var(--s4) var(--s4);
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    background: var(--ground);
    box-shadow: var(--shadow-float);
    color: var(--ink);
    font: 400 var(--text-ui) / 1.4 var(--sans);
  }
  .keys-head,
  .keys-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s3);
  }
  .keys-head {
    margin: 0;
    padding-bottom: var(--s3);
    border-bottom: 1px solid var(--line);
    font: 500 var(--text-label) / 1.3 var(--sans);
  }
  .keys-group {
    margin: var(--s3) 0 var(--s1);
    color: var(--ink-3);
    font: 500 var(--text-small) / 1.3 var(--sans);
  }
  .keys-row {
    min-height: 28px;
  }
  .keys-of {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--s1);
  }
  .keys-join {
    color: var(--ink-3);
    font-size: var(--text-small);
  }
  .keys .kbd {
    border-color: var(--edge);
    background: transparent;
    color: var(--ink-2);
  }
  .keys-note {
    margin: var(--s3) 0 0;
    color: var(--ink-2);
    font-size: var(--text-small);
  }
</style>
