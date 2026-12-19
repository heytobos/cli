<script lang="ts">
  import { tooltip } from '@tobos/site/tooltip';
  import { divider } from '@tobos/site/divider';
  import AArrowDown from '@lucide/svelte/icons/a-arrow-down';
  import AArrowUp from '@lucide/svelte/icons/a-arrow-up';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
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
  import type { PresenterSession } from '../activities.ts';
  import SessionChip from './SessionChip.svelte';
  import { showHash } from './address.ts';
  import { projectorUrl, type ViewerConfig } from './config.ts';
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
  import { NotesWriter, paragraphs } from './notes.svelte.ts';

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
  let audienceOpen = $state(false);
  /** The audience refused fullscreen to F here, as outside Chromium: it takes a click there. */
  let fullscreenRefused = $state(false);
  let now = $state(Date.now());

  let current: Player;
  let next: Player;
  let sync: ReturnType<typeof joinWindows>;

  /** Of all the scenes: a hidden scene keeps its number and counts. */
  const total = $derived(outline.scenes.length);
  const at = $derived(total ? position.scene + 1 : 0);
  const hiddenHere = $derived(!!outline.scenes[position.scene]?.hidden);
  const showing = $derived(audience !== null || audienceOpen);
  const results = liveResults();
  const scenes = $derived(chapters.flatMap((c) => c.scenes));
  const hasActivities = $derived(scenes.some((s) => s.activity));
  const chapterHere = $derived.by(() => {
    let n = 0;
    return chapters.findIndex((c) => position.scene < (n += c.scenes.length));
  });
  const digits = $derived(String(scenes.length).length);
  /** Each scene's notes, by its id, as the server has them. */
  let notes = $state<Record<string, string>>({});
  /** For someone who may edit the deck: what they type in the notes is saved. */
  const writesTo = untrack(() => config.notes);
  const writer = writesTo
    ? new NotesWriter(writesTo.url, (scene, text) => {
        notes = { ...notes, [scene]: text };
      })
    : undefined;
  /** The scene's notes, as typed here before the server has them. */
  const textHere = $derived.by(() => {
    const id = scenes[position.scene]?.id ?? '';
    return writer?.typed(id) ?? (Object.hasOwn(notes, id) ? notes[id]! : '');
  });
  const notesHere = $derived(paragraphs(textHere));
  const activityHere = $derived(scenes[position.scene]?.activity);
  /** Answers in the session, to every poll: before Present, what is left from the last one. */
  const answeredAll = $derived(
    Object.values(results.activities).reduce((sum, a) => sum + a.answered, 0),
  );
  const room = $derived(
    !showing
      ? `${results.joined} joined · ${answeredAll} answered`
      : activityHere
        ? `${results.joined} joined · ${results.activities[activityHere.id]?.answered ?? 0} answered`
        : `${results.joined} joined`,
  );
  /** Answers the room has given in this session, or the last one: the room's count shows them. */
  const answered = $derived(Object.keys(results.activities).length > 0);

  /**
   * The session the room's answers go into, as the server names it (activities.ts, sessionOf), and
   * how far the server's clock is ahead of this window's.
   */
  let session = $state<PresenterSession | null>(null);
  let skew = $state(0);
  /**
   * What this tab keeps of its presenting (sessionStorage), so a reload, or a release restarting the
   * server, changes nothing: the sessions it began, by Present or a new session, which the server
   * names in its answer to the report (`Tobos-Began`), and the answers each session had when it
   * first showed here. Any other session was carried on from before. Kept from the first report's
   * answer: until then the chip waits, rather than call a session it is beginning carried on.
   */
  interface Kept {
    began: string[];
    base: Record<string, number>;
  }
  const KEPT = `tobos:presenting:${typeof location === 'undefined' ? '' : location.pathname}`;
  let kept = $state<Kept | null>(
    (() => {
      try {
        const text = sessionStorage.getItem(KEPT);
        return text ? (JSON.parse(text) as Kept) : null;
      } catch {
        return null;
      }
    })(),
  );
  function keep(next: Kept) {
    kept = next;
    try {
      sessionStorage.setItem(KEPT, JSON.stringify(next));
    } catch {
      // Refused: the tab keeps it until the page goes.
    }
  }
  /** Stopped: a report still on its way doesn't keep again what the stop let go of. */
  let letGo = false;
  /** A report answered: the session it began, if it began one. */
  function heard(response: Response | undefined) {
    if (!response?.ok || letGo) return;
    const began = response.headers.get('tobos-began');
    const continued = response.headers.get('tobos-continued');
    const was = kept ?? { began: [], base: {} };
    // Continued, as the presenter asked: carried on, though this tab began it.
    if (continued) return keep({ ...was, began: was.began.filter((id) => id !== continued) });
    if (!kept || (began && !was.began.includes(began)))
      keep({ ...was, began: began ? [...was.began, began] : was.began });
  }
  /** The session as the chip says it, once the window has reported and heard which it is. */
  const sessionHere = $derived.by(() => {
    if (!session?.show || session.started === null || !kept || results.show !== session.show)
      return null;
    const clock = (ms: number) => new Date(ms - skew).toLocaleTimeString([], wallFormat);
    return {
      started: clock(session.started),
      // A new session asked for and not answered yet is this tab's too.
      carried: !kept.began.includes(session.show) && !(restarting && session.show !== asked),
      settled: answeredAll > (kept.base[session.show] ?? answeredAll),
      answers: answeredAll,
      previous: session.previous
        ? { started: clock(session.previous.started), answers: session.previous.answers }
        : null,
    };
  });
  // Each session's answers when it first shows here: the chip quietens at the next.
  $effect(() => {
    if (!showing || !session?.show || results.show !== session.show || !kept) return;
    if (!Object.hasOwn(kept.base, session.show))
      keep({ ...kept, base: { ...kept.base, [session.show]: answeredAll } });
  });

  /** The timer, from the first Present; the clock beside it is the time of day. */
  let timer = $state.raw(NEW_TIMER);
  const elapsed = $derived(seconds(timer, now));
  const pauseTimer = () => (timer = toggled(timer, (now = Date.now())));
  const resetting = new Confirm(3000);
  const stopping = new Confirm(3000);

  const storage = () => {
    try {
      return typeof localStorage === 'undefined' ? undefined : localStorage;
    } catch {
      // Reading it throws where the browser blocks a site's data.
      return undefined;
    }
  };
  let layout = $state<Layout>(loadLayout(storage()));
  let mainWidth = $state(0);
  let mainHeight = $state(0);
  let nowLabel = $state(0);
  let mainEl: HTMLElement;
  /** Whether the slides play their animations, in the room and on Now alike. */
  let animate = $state(loadAnimate(storage()));
  function toggleAnimate() {
    animate = !animate;
    sync.animate(animate);
    current.stage.animate(animate);
    saveAnimate(storage(), animate);
  }

  /** Notes come from the server, with a live deck: without, the slide takes the column. */
  const hasNotes = $derived(!!(config.live && config.events));
  /** Next's caption's height. */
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

  /** The layout a divider sets, put at `at` of `size`, each keeping what the others set. */
  const dividerAt = {
    left: (at: number, size: number): Partial<Layout> => ({ left: dragLeft(at, size) }),
    slide: (at: number, size: number): Partial<Layout> => ({ slide: dragSlide(at, size) }),
    next: (at: number, size: number): Partial<Layout> => ({ next: dragNext(at, size) }),
  };
  const nextAt = $derived(nextHead + 8 + (sized.next * 9) / 16 + 8 + GUTTER / 2);
  /**
   * The columns' or the slide's divider, moved first while Next is as wide as Now: Next's height
   * stays where it is, its divider's from now on, rather than Next jump to fill its column.
   */
  const holdNext = (which: 'left' | 'slide' | 'next'): Partial<Layout> =>
    which !== 'next' && sized.held ? { next: dragNext(nextAt, mainHeight) } : {};
  const fitAgain = () =>
    relayout({ left: DEFAULT_LAYOUT.left, slide: DEFAULT_LAYOUT.slide, next: DEFAULT_LAYOUT.next });

  /**
   * A divider (divider.ts) between two parts of the layout: dragged or moved by its arrows it lays
   * both slides out again, and this browser keeps where it was let go; a double click, or Enter,
   * on any of them fits them all again.
   */
  const splits = (which: 'left' | 'slide' | 'next') =>
    divider({
      orientation: which === 'left' ? 'vertical' : 'horizontal',
      move: (at, gutter) => {
        const area = (which === 'left' ? mainEl : gutter.parentElement!).getBoundingClientRect();
        layout = {
          ...layout,
          ...holdNext(which),
          ...(which === 'left'
            ? dividerAt.left(at - area.left, area.width)
            : dividerAt[which](at - area.top, area.height)),
        };
      },
      end: () => saveLayout(storage(), layout),
      nudge: (by) => {
        const held = holdNext(which);
        if (which === 'left')
          relayout({
            ...held,
            ...dividerAt.left(sized.left + GUTTER / 2 + by * 0.02 * mainWidth, mainWidth),
          });
        else if (which === 'next')
          relayout(dividerAt.next(nextAt + by * 0.02 * mainHeight, mainHeight));
        else
          relayout({
            ...held,
            ...dividerAt.slide(sized.pane + GUTTER / 2 + by * 0.02 * mainHeight, mainHeight),
          });
      },
      reset: fitAgain,
    });

  let notesEl = $state<HTMLElement>();
  let notesBelow = $state(0);
  let notesAbove = $state(false);
  const sceneId = $derived(scenes[position.scene]?.id);

  /** The notes being written, in a box in their place: the scene's they were opened on. */
  let writing = $state<{ scene: string; text: string; limit: number } | null>(null);
  let notesBox = $state<HTMLTextAreaElement>();
  const writes = $derived(!!writer && !!sceneId);

  /** The notes as a box, the caret at `caret` (where they were clicked), else at their end. */
  async function write(caret?: number) {
    if (!writer || !sceneId || writing) return;
    // Up to the limit, or as long as they are already: a story made into notes may have been.
    writing = { scene: sceneId, text: textHere, limit: Math.max(writesTo!.limit, textHere.length) };
    await tick();
    const at = caret ?? textHere.length;
    notesBox?.focus();
    notesBox?.setSelectionRange(at, at);
  }

  /** The box closes, what it holds saved. */
  function written() {
    if (!writing) return;
    writing = null;
    writer?.flush();
  }

  /**
   * The box loses the focus: to the page, which closes it; to another window, as the audience's,
   * which only saves it, and it has the focus again on coming back.
   */
  function boxLeft() {
    if (document.hasFocus()) written();
    else writer?.flush();
  }

  /** A click on the notes opens them to write, at the place clicked; not one that selected words. */
  function clickedNotes(event: MouseEvent) {
    if (!writes || event.button !== 0 || !getSelection()?.isCollapsed) return;
    const point = caretAt(event.clientX, event.clientY);
    const p = point?.node.parentElement?.closest<HTMLElement>('p[data-at]');
    void write(p && point ? Number(p.dataset.at) + point.offset : undefined);
  }

  /** The text and offset under a point, in every browser. */
  function caretAt(x: number, y: number): { node: Node; offset: number } | undefined {
    if (document.caretPositionFromPoint) {
      const at = document.caretPositionFromPoint(x, y);
      return at ? { node: at.offsetNode, offset: at.offset } : undefined;
    }
    const range = document.caretRangeFromPoint?.(x, y);
    return range ? { node: range.startContainer, offset: range.startOffset } : undefined;
  }

  /** In the box: Esc closes it; a clicker's PageDown and PageUp close it and step on as ever. */
  function boxKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      notesBox?.blur();
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      notesBox?.blur();
      // The speaker moving on: the list follows again, as for the same keys anywhere else.
      heldUntil = 0;
      move(moveOf(event.key === 'PageDown' ? 'next' : 'prev')!);
    }
  }

  // Another scene closes the box, saving what it holds for the scene it was opened on.
  $effect(() => {
    if (sceneId !== untrack(() => writing?.scene)) untrack(written);
  });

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

  /** ⇧↓ and ⇧↑: to the next paragraph that starts below the top, or the one before. */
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
  // Closed, the notes read as they were written.
  $effect(() => {
    if (!writing) void tick().then(measureNotes);
  });
  $effect(() => {
    void [notesHere, layout.notes, sized];
    untrack(() => void tick().then(measureNotes));
  });

  const seen = new SvelteSet<string>();
  function markSeen(at: Position) {
    const all = current.outline.scenes;
    if (!seen.size) for (let s = 0; s < at.scene; s++) if (!all[s]!.hidden) seen.add(all[s]!.id);
    if (all[at.scene]) seen.add(all[at.scene]!.id);
  }
  $effect(() => {
    if (showing) untrack(() => markSeen(position));
  });

  /** Where the presenter was before a jump in the list, as a hash: Back (⌫) goes there. */
  let back = $state<string | null>(null);
  const backTo = $derived(back === null ? undefined : parseHash(outline, back));

  let nav = $state<HTMLElement>();
  let moreScenes = $state(false);
  /** A scroll of the list by hand holds it there a few seconds; a key press lets it follow again. */
  let heldUntil = 0;
  let fromList = false;
  let listed = false;

  /** None in a deck with no chapters, whose one has no title. */
  const headingOf = (section: Element) =>
    section.querySelector<HTMLElement>('h3')?.offsetHeight ?? 0;
  const underHeading = (li: HTMLElement) => headingOf(li.closest('section')!) + 8;

  /** A scroll that leaves whole rows under the chapter's heading, stuck on top. */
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

  $effect(() => {
    void [mainHeight, sized.pane];
    void tick().then(measureList);
  });

  function refOf(p: Position): BeatRef {
    const scene = current.outline.scenes[p.scene]!;
    return { scene: scene.id, beat: scene.beats[p.beat]! };
  }

  /**
   * What the mouse points at in the list, shown in Next's frame once the pointer rests on it, so
   * one crossing the list flashes nothing. No fade: it dims a white slide toward the dark ground.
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
   * Where the pointer was at the last move: no preview until it moves from there, as the browser
   * says it is over something new when only what is under it changed.
   */
  let restingAt: { x: number; y: number } | null = null;
  let pointerAt = { x: -1, y: -1 };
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
  function peekSoon(to: Position | null, rest = PEEK_REST) {
    window.clearTimeout(peekTimer);
    if (to ? peek && same(to, peek) : !peek) return;
    peekTimer = window.setTimeout(() => peekAt(to), rest);
  }
  const peekStep = $derived.by(() => {
    const of = peek ? (outline.scenes[peek.scene]?.beats.length ?? 0) : 0;
    return peek && of > 1 && peek.beat < of - 1 ? { at: peek.beat + 1, of } : null;
  });
  const whole = (scene: number): Position => ({
    scene,
    beat: Math.max(0, (current.outline.scenes[scene]?.beats.length ?? 1) - 1),
  });

  function show(to: Position, publish: boolean, keepBack = false) {
    if (!keepBack && to.scene !== position.scene) back = null;
    if (showing) markSeen(to);
    // Next is what comes next again, and a preview still waiting doesn't come after the move.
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

  /** Presenting never waits for a report: a failed one is ignored, and the next puts it right. */
  let reported = false;
  let lastReport: Promise<unknown> = Promise.resolve();
  /** The end on its way: no move is reported after it, which would open the session again. */
  let ending: Promise<void> | undefined;
  function report(at: BeatRef) {
    if (ending || !config.live) return;
    reported = true;
    lastReport = post(config.live, at).then(heard);
  }

  /**
   * Presenting has stopped: everything open on the phones closes. As JSON, never a beacon: Safari
   * and Firefox send a beacon from this page (no referrer) with its origin as `null`, which the
   * server takes for another site's. After the last move's report, which landing after the end
   * would open the session again; for half a second at most, since the page is leaving.
   */
  function reportEnd(): Promise<void> {
    const live = config.live;
    if (ending || !live || !reported) return ending ?? Promise.resolve();
    reported = false;
    // The talk is over: Present again, in this tab as from the deck's page, carries the session on
    // from before rather than begin it, and says so.
    letGo = true;
    kept = null;
    try {
      sessionStorage.removeItem(KEPT);
    } catch {
      // Refused: nothing was kept.
    }
    ending = Promise.race([lastReport, new Promise((resolve) => setTimeout(resolve, 500))])
      .then(() => void post(live, { end: true }))
      .finally(() => (ending = undefined));
    return ending;
  }

  /** A report, as JSON; one that fails is ignored. It outlasts the page, which may be leaving. */
  function post(url: string, body: unknown): Promise<Response | undefined> {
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
   * zero, and the phones asked to join it. Or continue the session before instead of the new one
   * Present began, as after a break. Both from the session's chip, which asks before a new one;
   * the downloads keep every answer all the same.
   */
  let changingSession = $state(false);
  /** A new session asked for, and the session that was the room's then. */
  let restarting = $state(false);
  let asked: string | null = null;
  function changeSession(body: { restart: true } | { continue: true }) {
    if (!config.live || changingSession) return;
    changingSession = true;
    restarting = 'restart' in body;
    asked = session?.show ?? null;
    post(config.live, body)
      .then(heard)
      .finally(() => (changingSession = restarting = false));
  }

  function move({ by, delta }: Move) {
    const to = (by === 'beat' ? step : sceneStep)(current.outline, position, delta);
    // On the last beat, which has no move to carry it there, the room hears the finish by itself.
    if (by === 'beat' && delta === 1 && same(to, position)) {
      current.stage.finish();
      sync.finish();
    }
    show(to, true);
  }

  function jump(scene: number, beat: number) {
    const to = { scene, beat };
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

  /** Until the page has gone home, Stop stays, disabled, rather than turn back into Present. */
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
    silenceWindow();
    current = new Player(a.stage, config.manifest, {
      presenting: true,
      still: !animate,
      mountAhead: false,
      skeleton: true,
      bundle: config.bundle,
    });
    next = new Player(b.stage, config.manifest, {
      presenting: true,
      still: true,
      mountAhead: true,
      skeleton: true,
      bundle: config.bundle,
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
      onEnd: goHome,
      onAudience: (open) => {
        audienceOpen = open;
        if (open) timer = started(timer, (now = Date.now()));
      },
      onRefused: () => (fullscreenRefused = true),
      onFinish: () => current.stage.finish(),
      animating: () => animate,
      running: () => current.stage.running(),
      onState: (ref, pickUp) => {
        const to = parseHash(current.outline, `#${ref.scene}/${ref.beat}`);
        if (!to) return;
        show(to, false);
        if (pickUp) void current.stage.resume(pickUp.running, pickUp.since);
      },
    });
    // An audience already open, reloaded with this view, plays the animations as this one says.
    sync.animate(animate);
    // From the deck's page, which may be on a hidden scene: presenting begins at the next that shows.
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
    const leave = () => writer?.leave();
    window.addEventListener('pagehide', leave);
    const closed = window.setInterval(() => {
      if (audience?.closed) audience = null;
      now = Date.now();
    }, 500);
    // Back from a lost connection, the server may have forgotten where the presenter is.
    const unlisten =
      config.live && config.events
        ? listen(
            config.events,
            'note-texts',
            (data) => (notes = JSON.parse(data)),
            () => {
              if (showing) report(refOf(position));
            },
          )
        : undefined;
    // The session the room's answers go into, for the chip, from the same stream.
    const unlistenSession =
      config.live && config.events
        ? listen(config.events, 'session', (data) => {
            const next = JSON.parse(data) as PresenterSession;
            skew = next.now - Date.now();
            session = next;
          })
        : undefined;
    const stop = follow(
      config,
      () => [current, next],
      () => {
        outline = current.outline;
        chapters = current.manifest.chapters;
        title = current.manifest.title;
        // The players carried the place across the push, by scene: this window follows them.
        show(current.position ?? firstShown(current.outline), false);
      },
    );
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('message', onMessage);
      window.clearInterval(closed);
      window.clearTimeout(peekTimer);
      stopping.cancel();
      resetting.cancel();
      stop();
      unlisten?.();
      unlistenSession?.();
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

  let keysEl = $state<HTMLElement>();
  /** Its rows are there only while it is open: closed, their tooltips go with them. */
  let keysOpen = $state(false);
  let keysButton = $state<HTMLElement>();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  /** What it does, its keys (alternatives, each the keys held together), and the row's tooltip. */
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
  function placeKeys(event: ToggleEvent) {
    if (event.newState !== 'open' || !keysEl || !keysButton) return;
    const b = keysButton.getBoundingClientRect();
    keysEl.style.top = `${b.bottom + 8}px`;
    keysEl.style.right = `${Math.max(12, innerWidth - b.right)}px`;
    grow(keysEl, keysEl.getBoundingClientRect(), b);
  }
</script>

<!-- Each part is marked .tobos-chrome on-ink; none holds a slide, so a scene inherits none of it. -->
<div class="presenter">
  <!-- The sides share what is left equally, so the time stays put whatever either side holds. -->
  <header class="tobos-chrome on-ink">
    <div class="where">
      <strong>{title}</strong>
      <span class="meta at" {@attach tooltip({ text: `Scene ${at} of ${total}` })}
        >{at} / {total}</span
      >
      {#if showing && config.live && hasActivities && sessionHere}
        <SessionChip
          {...sessionHere}
          busy={changingSession}
          onnew={() => changeSession({ restart: true })}
          oncontinue={() => changeSession({ continue: true })}
        />
      {/if}
      {#if (showing || answered) && config.live && hasActivities}
        <span class="meta">{room}</span>
      {/if}
    </div>
    <div class="time" class:paused={timer.paused}>
      <span
        class="elapsed"
        role="timer"
        aria-label="Elapsed"
        {@attach tooltip({ kind: 'name', text: 'Elapsed time' })}>{duration(elapsed)}</span
      >
      <span class="ctls">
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
          }}><RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" /></button
        >
      </span>
      <span class="time-sep" aria-hidden="true"></span>
      <!-- One cell as wide as its widest reading, so the time doesn't move when it asks, nor at 10:00. -->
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
      {#if showing || stopped}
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
        <div class="box now" class:off={hiddenHere} bind:this={currentBox}></div>
      </div>
      {#if hasNotes}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="tobos-chrome on-ink divider divider-rule"
          role="separator"
          aria-orientation="horizontal"
          tabindex="0"
          aria-label="Slide and notes: drag, or ↑ ↓, to resize; double-click or Enter to reset"
          aria-valuenow={Math.round((sized.pane / mainHeight) * 100) || 0}
          {@attach tooltip({ text: 'Drag to resize, double-click or Enter to reset' })}
          {@attach splits('slide')}
        ></div>
        <div class="tobos-chrome on-ink notes-col">
          <div class="notes-head">
            <span class="cap">Notes</span>
            <span class="spacer"></span>
            {#if writer?.problem}
              <span class="problem" role="alert"
                ><CircleAlert size={14} strokeWidth={2} aria-hidden="true" /><span
                  {@attach tooltip({ kind: 'reveal', text: writer.problem })}>{writer.problem}</span
                ></span
              >
            {/if}
            {#if notesBelow && !writing}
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
          {#if writing}
            <textarea
              class="notes"
              style:font-size="{layout.notes}px"
              aria-label="Speaker notes"
              placeholder="Add notes"
              bind:this={notesBox}
              bind:value={writing.text}
              maxlength={writing.limit}
              oninput={() => writing && writer?.type(writing.scene, writing.text)}
              onblur={boxLeft}
              onkeydown={boxKey}></textarea>
          {:else}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
            <div
              class="notes"
              class:writes
              class:more={notesBelow > 0}
              class:above={notesAbove}
              style:font-size="{layout.notes}px"
              aria-label={writes ? 'Speaker notes: click, or Enter, to write' : 'Speaker notes'}
              tabindex={writes ? 0 : undefined}
              bind:this={notesEl}
              onscroll={measureNotes}
              onclick={clickedNotes}
              onkeydown={(event) => {
                if (event.key === 'Enter' && event.target === event.currentTarget) {
                  event.preventDefault();
                  void write();
                }
              }}
            >
              {#each notesHere as note (note.at)}<p data-at={note.at}>{note.text}</p>{:else}<p
                  class="none"
                >
                  {writes ? 'Add notes' : 'No notes for this scene.'}
                </p>{/each}
            </div>
          {/if}
        </div>
      {/if}
    </section>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="tobos-chrome on-ink divider divider-rule"
      role="separator"
      aria-orientation="vertical"
      tabindex="0"
      aria-label="Columns: drag, or ← →, to resize; double-click or Enter to reset"
      aria-valuenow={Math.round(((sized.left + GUTTER / 2) / mainWidth) * 100) || 0}
      {@attach tooltip({ text: 'Drag to resize, double-click or Enter to reset' })}
      {@attach splits('left')}
    ></div>
    <aside>
      <div class="tobos-chrome on-ink next-head" bind:offsetHeight={nextHead}>
        <!-- A scene pointed at in the list: a tag says the frame shows it, not what comes next. -->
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
      <div class="next-frame" class:peeking={peek} style:max-width="{sized.next}px">
        <div class="box next" class:end={atEnd && !peek} bind:this={nextBox}></div>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="tobos-chrome on-ink divider divider-rule"
        role="separator"
        aria-orientation="horizontal"
        tabindex="0"
        aria-label="Next and scenes: drag, or ↑ ↓, to resize; double-click or Enter to reset"
        aria-valuenow={Math.round((nextAt / mainHeight) * 100) || 0}
        {@attach tooltip({ text: 'Drag to resize, double-click or Enter to reset' })}
        {@attach splits('next')}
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
          // Over no scene: Next again, after a moment, so crossing a heading doesn't flash it.
          pointerMoved(event);
          if (event.pointerType !== 'mouse' || (event.target as Element).closest('li')) return;
          hover(null, 150);
        }}
      >
        {#each chapters as chapter, c (chapter.id)}
          <section class:here={chapterHere === c}>
            {#if chapter.title}<h3>{chapter.title}</h3>{/if}
            <ol>
              {#each chapter.scenes as scene, s (scene.id)}
                {@const index = sceneIndex(c, s)}
                <li
                  class:current={index === position.scene}
                  class:hidden={scene.hidden}
                  class:done={index !== position.scene && seen.has(scene.id)}
                  class:peeked={peek?.scene === index}
                  aria-current={index === position.scene ? 'step' : undefined}
                  onpointerover={(event) => {
                    pointerMoved(event);
                    // Not a step's dot: entering straight onto one, the row's turn would come after its.
                    if (
                      event.pointerType === 'mouse' &&
                      !(event.target as Element).closest('[data-beat]')
                    )
                      hover(whole(index));
                  }}
                >
                  <!-- The row is the button, its ::after the whole row. -->
                  <button
                    class="scene"
                    onclick={(event) => {
                      jump(index, 0);
                      // Clicked, the pointer moved within the row previews nothing.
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
                  <!-- Every step, not a page of them, as the presenter goes to any. -->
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
  /* The ground is written out: the tokens are set only on the chrome's parts, never round a slide. */
  .presenter {
    position: fixed;
    inset: 0;
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 12px;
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
  header {
    display: grid;
    /* The buttons' column never narrower than the buttons: the title's gives way first. */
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
  /* The title gives way first: the presenter knows it, and not the room's count beside it. */
  header strong {
    flex-shrink: 1000;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 600 var(--text-heading) / 1.35 var(--sans);
    letter-spacing: var(--track-title);
  }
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
  /* A block, so the Now caption's row is as tall as Next's beside it. */
  .now-label .cap {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .now-label .tag {
    margin-left: var(--s2);
    vertical-align: middle;
  }
  .flag {
    color: var(--ink);
  }
  /* A letterbox. The tokens stop above the slides, so their values are written out. */
  .box {
    box-sizing: border-box;
    background: transparent;
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  /* A hairline round each slide, so a dark one doesn't melt into the ground. */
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
  /* 2px, so the frame alone says it from a lectern, without the caption read. */
  .next-frame.peeking::before {
    content: '';
    position: absolute;
    inset: -4px;
    border: 2px dashed #a5adbf;
    pointer-events: none;
  }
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
  .peek-step {
    flex: none;
    margin-left: calc(var(--s1) - var(--s2));
    white-space: nowrap;
  }
  .peek-cap .tag {
    flex: none;
  }
  .box.next.end {
    border: 1px dashed rgba(255, 255, 255, 0.14);
  }
  .box.next.end :global(.tobos-stage) {
    visibility: hidden;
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
  /* To whoever writes them, a blank line apart, as in the box they are written in. */
  .notes.writes {
    cursor: text;
  }
  .notes.writes p {
    margin-bottom: 1lh;
  }
  /* One --s1 short of the column's end, for its ring, half that out and as wide, to show whole. */
  textarea.notes {
    display: block;
    width: calc(100% - var(--s1));
    margin-bottom: var(--s1);
    padding: 0 0 1.2em;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: inherit;
    line-height: 1.5;
    resize: none;
  }
  /* The one ring, a little outside the words: while it shows, the keys type rather than step. */
  textarea.notes:focus-visible,
  textarea.notes:focus {
    outline: var(--focus);
    outline-offset: calc(var(--s1) / 2);
  }
  textarea.notes::placeholder {
    color: var(--ink-2);
  }
  /* What went wrong, in the head, as the box under it fills the column: a mark in the danger red;
     the words stay white, on one line, cut short where the column is narrow. */
  .problem {
    display: flex;
    align-items: center;
    gap: var(--s1);
    min-width: 0;
    overflow: hidden;
    color: var(--ink);
    font: 500 var(--text-label) / 1.3 var(--sans);
    white-space: nowrap;
  }
  .problem :global(svg) {
    flex: none;
    color: var(--danger);
  }
  .problem span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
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

  /* Time */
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
  /* Room for 1:00:00 kept from the start, as a lecture runs past the hour. */
  .elapsed {
    min-width: 7ch;
    text-align: right;
    font: 500 var(--text-title) / var(--control) var(--sans);
    font-variant-numeric: tabular-nums;
  }
  .time.paused .elapsed {
    color: var(--ink-3);
  }
  .clock-cell {
    align-items: center;
  }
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

  /* As tall as the Back button, so it doesn't jump when it comes. */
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
  /* The scene on stage has the brand's red at its edge: where the talk is, while presenting, is the
     one place outside the app label that red marks a position (VOICE.md). */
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
  /* The keys: a menu's popover, its edge a hairline, as the dark swallows its shadow. */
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
