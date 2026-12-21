/**
 * A share link's captions: the deck's words for someone going through it alone, a label under the
 * slide (the deck page's Caption tab writes them; app/src/lib/server/captions.ts keeps them).
 *
 * - Where: under the slide, on every window, starting where the slide starts and at most 34 em
 *   wide, so it starts in the same place on every scene and every deck, and only its end moves,
 *   into the black below.
 * - How tall: as the deck's longest caption (or beat's line) needs, up to six lines, so the slide
 *   stays put from scene to scene; a longer one scrolls, its edge fading. A phone held upright, whose slide is
 *   full width anyway, gives it all the height left, slide and caption from the top.
 * - What: the scene's place in the deck ("3 / 12"), then its caption. On a scene of several beats,
 *   the beat's own line of it (@tobos/deck/captions), and after the scene's place the beats' dots,
 *   the contents' own: the beat on stage in ink, a dot's number under the pointer, a click putting
 *   that beat on stage.
 * - Dragging: the divider trades the slide's size against the caption's room, the slide's top
 *   fixed, and stops where the trade stops paying. The link remembers it.
 * - Control: a Captions button first in the bar, and C, as on YouTube. On from the start; the link
 *   remembers the choice. A deck without captions shows no button, and its bar stays as it is;
 *   with captions, on a narrow screen, the bar's buttons are icons, inside the slide's corners.
 * - Motion: turning captions off fades them before the slide grows over their place; turning them
 *   on shows them once it has made room. None with less motion asked for.
 */
import { divider as splits } from '@tobos/site/divider';
import { hasTooltip, setTooltip } from '@tobos/site/tooltip';
import { captionLines, captionOfBeat } from '@tobos/deck/captions';
import { strip, type Strip } from './contents.svelte.ts';
import { onSwipe, onTap } from './taps.ts';

export interface CaptionsDeck {
  scenes: () => { id: string; title: string; beats: readonly string[] }[];
  scene: () => number | undefined;
  /** The beat on stage, of the scene's. */
  beat: () => number | undefined;
  /** A step of the deck, as a tap or swipe on the slide makes. */
  step: (delta: 1 | -1) => void;
  /** A beat of a scene put on stage, as a click on its dot does. */
  goTo: (scene: number, beat: number) => void;
}

const KEY = 'tobos:captions';
const SIZE_KEY = 'tobos:captions-size';
/** The share of spare height above slide and caption: a little above the middle, as a picture hangs. */
const HEADROOM = 0.4;
/** The control's time, as the tokens have it (--t-ui), in ms. */
const T_UI = 200;

/** The slide's share of its full size as its divider was last dragged; undefined fits it. */
function loadShare(): number | undefined {
  try {
    const kept = Number(localStorage.getItem(SIZE_KEY));
    return kept >= 0.2 && kept <= 1 ? kept : undefined;
  } catch {
    return undefined;
  }
}

function saveShare(share: number | undefined) {
  try {
    if (share === undefined) localStorage.removeItem(SIZE_KEY);
    else localStorage.setItem(SIZE_KEY, String(Math.round(share * 1000) / 1000));
  } catch {
    // Private browsing: until the page closes.
  }
}

export function captions(
  root: HTMLElement,
  texts: Record<string, string>,
  deck: CaptionsDeck,
): { moved: () => void } {
  const html = document.documentElement;
  // A deck without captions: its link as it was, nothing added.
  if (!Object.values(texts).some((c) => c.trim())) return { moved: () => {} };
  document.head.append(style());
  // A deck with captions has a button more: on a narrow screen the bar's buttons become icons,
  // named for a screen reader by their words.
  html.classList.add('tc-icons');
  nameTheButtons();

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = matchMedia('(pointer: coarse)');

  // The ground around slide and caption steps the deck too, as the slide does: a tap (back on the
  // window's left third), a swipe sideways. On a phone it is where the thumb is.
  const ground = document.createElement('div');
  ground.className = 'tc-ground';
  ground.setAttribute('aria-hidden', 'true');
  document.body.append(ground);
  onTap(ground, deck.step);
  onSwipe(ground, deck.step);

  const label = document.createElement('aside');
  label.className = 'tc-label tobos-chrome on-ink';
  label.setAttribute('aria-label', 'Caption');
  label.setAttribute('aria-live', 'polite');
  document.body.append(label);
  // The caption steps the deck as the slide does; up and down still scroll a long one, and words
  // being selected don't step. A click in its scrollbar scrolls, not steps.
  label.addEventListener(
    'pointerup',
    (event) => {
      if (event.clientX >= label.getBoundingClientRect().left + label.clientWidth)
        event.stopImmediatePropagation();
    },
    true,
  );
  onTap(label, deck.step);
  onSwipe(label, deck.step);
  // In focus, a long caption's own keys scroll it; ← → still step the deck.
  label.addEventListener('keydown', (event) => {
    const scrolls = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(
      event.key,
    );
    if (scrolls && label.scrollHeight > label.clientHeight + 1) event.stopPropagation();
  });
  label.addEventListener('scroll', () => cue(), { passive: true });

  let open = true;
  try {
    open = localStorage.getItem(KEY) !== 'false';
  } catch {
    // Storage blocked: on.
  }
  const button = captionsButton(() => setOpen(!open, true));
  const attach = () => {
    const right = document.querySelector('.tobos-share-bar:not(.tobos-share-left)');
    if (!right) return void requestAnimationFrame(attach);
    right.prepend(button);
  };
  attach();
  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if ((event.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return;
    if (event.key === 'c' || event.key === 'C') setOpen(!open, true);
  });

  /** The longest caption's height in the label at `width` and `size`. */
  const probe = document.createElement('aside');
  probe.className = 'tc-label tobos-chrome on-ink tc-probe';
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  // Kept by width and size, so laying out on every frame of a drag measures nothing again; a face
  // arriving clears it.
  const measured = new Map<string, number>();
  const tallest = (width: number, size: number) => {
    const key = `${Math.round(width)}|${size}`;
    const known = measured.get(key);
    if (known !== undefined) return known;
    probe.style.width = `${width}px`;
    probe.style.fontSize = `${size}px`;
    let most = 0;
    const scenes = deck.scenes();
    for (const [i, scene] of scenes.entries()) {
      // Each of its beats' lines, the last with the lines after it; one caption, one beat.
      const text = texts[scene.id] ?? '';
      const beats = scene.beats.length;
      const shown = beats > 1 ? Math.min(beats, captionLines(text).length) : 1;
      for (let beat = 0; beat < shown; beat++) {
        fill(probe, i, scenes.length, captionOfBeat(text, beat, beats), beats > 1);
        most = Math.max(most, probe.scrollHeight);
      }
    }
    measured.set(key, most);
    return most;
  };

  /** The window's safe-area insets (a phone's notch and home bar), which the caption keeps clear of. */
  const safe = document.createElement('div');
  safe.className = 'tc-safe';
  document.body.append(safe);
  const insets = () => {
    const s = getComputedStyle(safe);
    return {
      right: parseFloat(s.paddingRight) || 0,
      bottom: parseFloat(s.paddingBottom) || 0,
      left: parseFloat(s.paddingLeft) || 0,
    };
  };

  type Place = {
    slide: { x: number; y: number; w: number };
    label: { x: number; y: number; w: number; h: number };
    size: number;
    /** The slide's width with no captions: what a dragged size is a share of. */
    full: number;
    gap: number;
    /** Whether the divider shows: not on a phone held upright, whose slide is full width. */
    drag: boolean;
    /** The slide's least and most width while dragging. */
    least: number;
    most: number;
  };
  let share = loadShare();

  /**
   * Where the slide and its label go in a W × H window, the slide at `asked` of its full size
   * (undefined: as last dragged, or fitted to the captions). The slide's top stays where the
   * fitted slide has it, whatever its size, and it stays centred across, so a drag changes its size
   * and nothing else.
   */
  const place = (W: number, H: number, asked = share): Place => {
    // A phone held upright: full width, no divider. A small screen: the tighter spacing.
    const upright = W < 600;
    const small = Math.min(W, H) < 600 || W < 1200;
    const pad = small ? 16 : 24;
    const gap = small ? 16 : 24;
    const safeArea = insets();
    const edge = {
      right: Math.max(pad, safeArea.right),
      bottom: Math.max(pad, safeArea.bottom),
      left: Math.max(pad, safeArea.left),
    };
    const fit = (w: number, h: number) => Math.max(0, Math.min(w, (h * 16) / 9));
    const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));
    // Height to spare goes two fifths above, the rest below; none to spare: the slide fills it.
    // On a phone held upright, slide and caption one column from the top, as a video's page has
    // them: there is height enough under them.
    const headroom = (spare: number) => (upright ? 0 : Math.max(0, Math.round(spare * HEADROOM)));
    const full = fit(W, H);
    // The system's sizes: reading type from a tablet up (--text-read), the app's on a phone.
    const size = W >= 600 ? 17 : 14;
    // A slide not quite the window's width would leave slivers thinner than the caption's margin:
    // it either meets both edges or keeps the margin.
    const snap = (w: number) => (w >= W - 0.5 ? W : Math.min(w, W - edge.left - edge.right));
    // The caption's room: the longest caption, at most six lines and a quarter of the window,
    // where more would shrink the slide; all the height a full-width slide leaves, where it
    // wouldn't (a phone held upright). A longer one scrolls.
    const head = size * 1.9;
    const free = Math.floor(H - (W * 9) / 16 - gap - edge.bottom);
    const cap = Math.max(free, Math.min(Math.round(head + size * 1.5 * 6), Math.round(H / 4)));
    const reserve = (width: number) => Math.min(tallest(width, size), cap);
    let labelW = Math.min(size * 34, W - edge.left - edge.right);
    let textH = reserve(labelW);
    let fitted = snap(fit(W, H - gap - textH - edge.bottom));
    // A slide narrower than the caption: the caption as wide as the slide, measured again, until
    // the slide it leaves is no narrower; a caption grown a line could narrow the slide once more.
    for (let tries = 0; fitted < W && fitted < labelW && tries < 8; tries++) {
      labelW = Math.floor(fitted);
      textH = reserve(labelW);
      fitted = snap(fit(W, H - gap - textH - edge.bottom));
    }
    // Not settled even so: the caption keeps to the slide's width, measured at it, and scrolls
    // what the room left doesn't hold.
    if (fitted < W && fitted < labelW) {
      labelW = Math.floor(fitted);
      textH = reserve(labelW);
    }
    const y = headroom(H - ((fitted * 9) / 16 + gap + textH + edge.bottom));
    const drag = !upright;
    // The least the caption keeps: three lines. The least the slide: 35%, and never narrower than
    // the caption, which would hang past it.
    const leastText = Math.min(textH, Math.round(head + size * 1.5 * 3));
    const most = snap(fit(W, H - y - gap - leastText - edge.bottom));
    const least = Math.min(most, Math.max(full * 0.35, labelW));
    const w = asked === undefined || !drag ? fitted : snap(clamp(asked * full, least, most));
    const h = (w * 9) / 16;
    const x = Math.round((W - w) / 2);
    // Fitted, as tall as the reserve; dragged, all the room the slide leaves.
    const room = Math.max(0, Math.floor(H - y - h - gap - edge.bottom));
    const labelH = asked === undefined || !drag ? Math.min(textH, room) : room;
    const labelX = Math.max(x, edge.left);
    return {
      slide: { x, y, w },
      label: {
        x: labelX,
        y: Math.round(y + h + gap),
        w: Math.min(labelW, W - labelX - edge.right),
        h: labelH,
      },
      size,
      full,
      gap,
      drag,
      least,
      most,
    };
  };

  // The divider between the slide and its label, as the presenter's view has them.
  const divider = document.createElement('div');
  divider.className = 'tc-divider divider divider-rule tobos-chrome on-ink';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', 'horizontal');
  divider.setAttribute(
    'aria-label',
    'Slide and caption: drag, or ↑ ↓, to resize; Enter or double-click to reset',
  );
  divider.tabIndex = 0;
  setTooltip(divider, { text: 'Drag to resize, double-click or Enter to reset' });
  document.body.append(divider);

  /** Whether a long caption has more below or above, shown by its edge fading; and then focusable. */
  const cue = () => {
    const over = label.scrollHeight > label.clientHeight + 1;
    label.classList.toggle(
      'tc-more',
      over && label.scrollTop + label.clientHeight < label.scrollHeight - 1,
    );
    label.classList.toggle('tc-above', over && label.scrollTop > 1);
    if (over) label.tabIndex = 0;
    else label.removeAttribute('tabindex');
  };

  let last: Place | undefined;
  /** The caption in its box under the slide, for the scene it shows. */
  const placeLabel = () => {
    const p = last;
    if (!p || !open) return;
    Object.assign(label.style, {
      left: `${p.label.x}px`,
      top: `${p.label.y}px`,
      width: `${p.label.w}px`,
      maxHeight: `${p.label.h}px`,
      fontSize: `${p.size}px`,
    });
    cue();
  };

  let settling = 0;
  /** The slide's box, at once or eased (`animate`); the label and the divider under it. */
  const layout = (animate = false) => {
    const W = innerWidth;
    const H = innerHeight;
    const moving = animate && !still.matches;
    html.classList.toggle('tc-moving', moving);
    window.clearTimeout(settling);
    if (moving)
      settling = window.setTimeout(
        () => html.classList.remove('tc-moving', 'tc-appearing'),
        T_UI + 40,
      );
    else html.classList.remove('tc-appearing');
    if (!open) {
      // The slide fitted to the window, its box too, so the bar stays in the slide's corners.
      const w = Math.min(W, (H * 16) / 9);
      const h = (w * 9) / 16;
      Object.assign(root.style, {
        inset: 'auto',
        left: `${Math.round((W - w) / 2)}px`,
        top: `${Math.round((H - h) / 2)}px`,
        width: `${Math.round(w)}px`,
        height: `${Math.round(h)}px`,
      });
      label.classList.remove('tc-shown');
      divider.hidden = true;
      return;
    }
    const p = (last = place(W, H));
    const sh = Math.round((p.slide.w * 9) / 16);
    Object.assign(root.style, {
      inset: 'auto',
      left: `${Math.round(p.slide.x)}px`,
      top: `${p.slide.y}px`,
      width: `${Math.round(p.slide.w)}px`,
      height: `${sh}px`,
    });
    placeLabel();
    label.classList.add('tc-shown');
    divider.hidden = !p.drag;
    const pct = (x: number) => String(Math.round((x / p.full) * 100));
    divider.setAttribute('aria-valuenow', pct(p.slide.w));
    divider.setAttribute('aria-valuemin', pct(p.least));
    divider.setAttribute('aria-valuemax', pct(p.most));
    // Its strip within the gap; for a finger, wider, over the slide's and the caption's edges.
    const thick = coarse.matches ? p.gap + 16 : Math.min(18, p.gap);
    Object.assign(divider.style, {
      left: `${Math.round(p.slide.x)}px`,
      top: `${Math.round(p.slide.y + sh + p.gap / 2 - thick / 2)}px`,
      width: `${Math.round(p.slide.w)}px`,
      height: `${thick}px`,
    });
  };

  /** Where a layout puts the divider's middle. */
  const dividerAt = (p: Place) => p.slide.y + (p.slide.w * 9) / 16 + p.gap / 2;

  /** The slide's share that puts the divider at `at`; the divider moves down as it grows. */
  const shareAt = (at: number) => {
    let low = 0.2;
    let high = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (dividerAt(place(innerWidth, innerHeight, mid)) < at) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  };
  /** Keep the share the slide actually has, not the one asked past a limit. */
  const keep = () => {
    if (!last) return;
    share = last.slide.w / last.full;
    saveShare(share);
  };
  const reset = () => {
    share = undefined;
    saveShare(share);
    layout(true);
  };

  // Dragged, or in focus moved by ↑ ↓, not the deck; a double click, or Enter, fits the slide to
  // the captions again (divider.ts).
  splits({
    orientation: 'horizontal',
    move: (at) => {
      if (!last) return;
      share = shareAt(at);
      layout(false);
    },
    end: keep,
    nudge: (by) => {
      if (!last) return;
      share = last.slide.w / last.full + by * 0.03;
      layout(false);
      keep();
    },
    reset,
  })(divider);

  // The grip shows while the pointer moves or a finger touches, as the bar does, and on hover or
  // focus. The bar wakes for the ground and the caption as for the slide.
  let awake = 0;
  const wake = (event: PointerEvent) => {
    html.classList.add('tc-awake');
    clearTimeout(awake);
    awake = window.setTimeout(() => html.classList.remove('tc-awake'), 2500);
    if (!root.contains(event.target as Node)) root.dispatchEvent(new PointerEvent('pointermove'));
  };
  addEventListener('pointermove', wake);
  addEventListener('pointerdown', wake);

  // One head, kept from scene to scene and beat to beat: its place written over, its dots (the
  // scene's, while it has several) given the next scene's beats. The words under it change at
  // once, as subtitles do: any fade between two lines reads as a flicker.
  const dotsHost = document.createElement('span');
  const head = headOf(0, 0, dotsHost);
  let dots: { beats: string; strip: Strip } | undefined;
  let drawn: string | undefined;
  const draw = () => {
    const scenes = deck.scenes();
    const at = deck.scene() ?? 0;
    const scene = scenes[at];
    if (!scene) return;
    const beats = scene.beats.length;
    const beat = Math.min(deck.beat() ?? 0, Math.max(0, beats - 1));
    if (head.parentNode !== label) label.replaceChildren(head);
    number(head, at, scenes.length);
    dotsHost.hidden = beats < 2;
    // A dot in focus, hidden: let go of it, so no key presses it for a beat this scene hasn't.
    if (beats < 2 && dotsHost.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
    if (beats > 1) {
      const ids = scene.beats.join(' ');
      if (!dots)
        dots = {
          beats: ids,
          strip: strip(
            dotsHost,
            [...scene.beats],
            (k) => deck.goTo(deck.scene() ?? 0, k),
            () => {},
          ),
        };
      else if (dots.beats !== ids) {
        dots.beats = ids;
        dots.strip.beats([...scene.beats]);
      }
      dots.strip.set({ on: true, current: beat, pointed: -1 });
    }
    const words = captionOfBeat(texts[scene.id] ?? '', beat, beats);
    // The same words held over a beat are drawn once: only the dots move.
    const key = `${scene.id}\n${words}`;
    if (drawn === key) return;
    drawn = key;
    while (head.nextSibling) head.nextSibling.remove();
    head.after(...paragraphs(words));
    label.scrollTop = 0;
    placeLabel();
  };

  const setOpen = (on: boolean, chosen = false) => {
    open = on;
    if (chosen)
      try {
        localStorage.setItem(KEY, String(on));
      } catch {
        // Private browsing: until the page closes.
      }
    button.setAttribute('aria-pressed', String(on));
    setTooltip(button, { kind: 'name', text: `${on ? 'Hide' : 'Show'} captions`, shortcut: 'C' });
    button.setAttribute('aria-label', on ? 'Hide captions' : 'Show captions');
    button.querySelector('svg')!.innerHTML = on ? CAPTIONS : CAPTIONS_OFF;
    // Turning on, the caption waits for the slide to make room before it shows.
    html.classList.toggle('tc-appearing', on && chosen && !still.matches);
    if (on) draw();
    layout(chosen);
  };

  let resizing = 0;
  addEventListener('resize', () => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(() => layout(false));
  });
  // Measured again once a face arrives, which changes every caption's height.
  void document.fonts.ready.then(() => layout(false));
  document.fonts.addEventListener('loadingdone', () => {
    measured.clear();
    layout(false);
  });
  setOpen(open);
  return { moved: () => open && draw() };
}

/**
 * The scene's place in the deck and, on a scene of several beats, its dots (`beats`: the strip's
 * host, or `true` for a stand-in as tall, measuring); then its words.
 */
function fill(
  el: HTMLElement,
  at: number,
  total: number,
  text: string | undefined,
  beats: HTMLElement | boolean,
) {
  el.replaceChildren(headOf(at, total, beats), ...paragraphs(text));
}

/** The head: the scene's place in the deck, then its dots' host, if it has one. */
function headOf(at: number, total: number, beats: HTMLElement | boolean) {
  const head = document.createElement('div');
  head.className = 'tc-head';
  head.append(document.createElement('span'), document.createElement('span'));
  number(head, at, total);
  if (beats) {
    const host = beats === true ? document.createElement('span') : beats;
    host.className = 'tc-beats';
    head.append(host);
  }
  return head;
}

/** The head's place written over: "3 / 12", only where it changed, the label being live. */
function number(head: Element, at: number, total: number) {
  const label = `Scene ${at + 1} of ${total}`;
  if (head.getAttribute('aria-label') === label) return;
  head.children[0]!.textContent = String(at + 1);
  head.children[1]!.textContent = `/ ${total}`;
  head.setAttribute('aria-label', label);
}

/** A caption's paragraphs. */
function paragraphs(text: string | undefined) {
  return (text ?? '')
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const p = document.createElement('p');
      p.textContent = t;
      return p;
    });
}

/** The bar's buttons as icons alone: their words become their names and tooltips. */
function nameTheButtons() {
  const run = () => {
    const buttons = document.querySelectorAll<HTMLButtonElement>('.tobos-share-bar button');
    if (!buttons.length) return void requestAnimationFrame(run);
    for (const b of buttons) {
      const words = b.querySelector('span')?.textContent?.trim();
      if (words && !b.getAttribute('aria-label')) b.setAttribute('aria-label', words);
      if (words && !hasTooltip(b)) setTooltip(b, { kind: 'name', text: words });
    }
  };
  run();
}

// Lucide's captions icon (ISC); off, struck through, as Animations has it.
const CAPTIONS =
  '<rect width="18" height="14" x="3" y="5" rx="2" ry="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/>';
const CAPTIONS_OFF = `${CAPTIONS}<path d="m2 2 20 20"/>`;

function captionsButton(onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'btn tc-button';
  element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${CAPTIONS}</svg><span>Captions</span>`;
  element.addEventListener('click', (event) => {
    // Clicked, the arrows and space step the deck again, rather than press this; pressed from
    // the keyboard, it keeps the focus, so it can be pressed back.
    if (event.detail > 0) element.blur();
    onClick();
  });
  return element;
}

function style(): HTMLStyleElement {
  const el = document.createElement('style');
  el.textContent = `
/* The bar on a narrow screen: icons alone, inside the slide's corners (the slide's box is #tobos),
   so the Captions button fits beside the others; a wider one keeps their words. */
@media (width < 640px) {
  html.tc-icons .tobos-share-bar .btn > span { display: none; }
  html.tc-icons .tobos-share-bar .btn { padding-inline: 0; width: 36px; justify-content: center; }
  /* Making the PDF, or failing to: the button says so in words again. */
  html.tc-icons .tobos-share-bar .btn:is(:disabled, .tobos-failed) { width: auto; padding-inline: 12px; gap: 8px; }
  html.tc-icons .tobos-share-bar .btn:is(:disabled, .tobos-failed) > span { display: inline; }
}
.tobos-share-bar .tc-button[aria-pressed='false'] { color: var(--ink-2); }

/* The slide over the caption: growing into its place, it covers it, never the other way. */
#tobos { z-index: 2; }
.tc-ground { position: fixed; inset: 0; z-index: 0; touch-action: manipulation; }
.tc-safe { position: fixed; visibility: hidden; pointer-events: none; width: 0; height: 0;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }

/* Turning captions on or off, or a reset: the slide's box moves in the UI's time; letterbox()
   refits it. The caption moves with it; the divider waits until it has. */
html.tc-moving #tobos { transition: left var(--t-ui, .2s) var(--ease, ease), top var(--t-ui, .2s) var(--ease, ease),
  width var(--t-ui, .2s) var(--ease, ease), height var(--t-ui, .2s) var(--ease, ease); }
html.tc-moving .tc-divider { opacity: 0; transition: none; }
.tc-divider { transition: opacity .15s var(--ease, ease); }

/* The label: type alone, no box, on the dark ground. */
.tc-label.on-ink { position: fixed; z-index: 1; touch-action: pan-y; -webkit-user-select: text; user-select: text; box-sizing: border-box; margin: 0; background: none;
  color: var(--ink); font-family: var(--sans); font-weight: 400; line-height: 1.5; overflow: auto; overflow-wrap: anywhere; overscroll-behavior: contain;
  opacity: 0; visibility: hidden; transition: opacity 90ms var(--ease), visibility 0s linear 90ms;
  scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.25) transparent; }
.tc-label.on-ink.tc-shown { opacity: 1; visibility: visible; transition: opacity .15s var(--ease), visibility 0s; }
html.tc-moving .tc-label.on-ink.tc-shown { transition: opacity .15s var(--ease), visibility 0s,
  left var(--t-ui) var(--ease), top var(--t-ui) var(--ease), width var(--t-ui) var(--ease), max-height var(--t-ui) var(--ease); }
html.tc-appearing .tc-label.on-ink.tc-shown { transition: opacity .15s var(--ease) var(--t-ui), visibility 0s; }
.tc-label:focus-visible { outline: var(--focus); outline-offset: var(--focus-offset); }
.tc-label.tc-probe { visibility: hidden !important; opacity: 0 !important; left: -10000px; top: 0; max-height: none; }
/* A long caption: its edge fades where there is more, as the presenter's notes do. */
.tc-label.tc-more { mask-image: linear-gradient(to bottom, #000 calc(100% - 1.5em), transparent); }
.tc-label.tc-above { mask-image: linear-gradient(to bottom, transparent, #000 1.5em); }
.tc-label.tc-above.tc-more { mask-image: linear-gradient(to bottom, transparent, #000 1.5em, #000 calc(100% - 1.5em), transparent); }
.tc-label p { margin: 0 0 .6em; text-wrap: pretty; }
.tc-label p:last-child { margin-bottom: 0; }
.tc-label .tc-head { display: flex; gap: .4em; align-items: baseline; margin-bottom: .5em;
  font: 400 var(--text-small)/1.4 var(--mono); font-variant-numeric: tabular-nums; color: var(--ink-3); }
.tc-label .tc-head:last-child { margin-bottom: 0; }
/* The beats' dots after the scene's place, centred on its line, the strip's own size. */
.tc-label .tc-beats { display: flex; align-self: center; min-height: 5px; margin-left: .6em; }
.tc-label .tc-beats[hidden] { display: none; }

/* The divider: the look's (.divider), shown only while the pointer moves, it has the focus or it is
   dragged. */
.tc-divider.on-ink { position: fixed; z-index: 3; }
.tc-divider[hidden] { display: none; }
.tc-divider.divider::before, .tc-divider.divider::after { opacity: 0;
  transition: opacity var(--t-ui) var(--ease), background-color var(--t-ui) var(--ease); }
html.tc-awake .tc-divider::before, html.tc-awake .tc-divider::after,
.tc-divider:is(:hover, :focus-visible, [data-dragging])::before,
.tc-divider:is(:hover, :focus-visible, [data-dragging])::after { opacity: 1; }

@media (prefers-reduced-motion: reduce) {
  .tc-label.on-ink, .tc-label.on-ink.tc-shown, .tc-divider, .tc-divider::before, .tc-divider::after { transition: none !important; }
}
`;
  return el;
}
