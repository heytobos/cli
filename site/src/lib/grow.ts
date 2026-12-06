/**
 * How what opens moves: what belongs to something comes from it. A menu or popover grows out of
 * what opened it, from the edge that meets it; a dialog, which belongs to no control, appears in
 * place. Each closes by fading, in half the time. In a narrow window (SHEET) a sheet rises from
 * the foot instead. Under reduced motion only the fades stay. In --t-ui on --ease (VOICE.md,
 * Motion); rows that make room slide on Svelte's cubicOut, as flip takes a function.
 */
import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

/** Where a menu is a sheet from the foot, not a popover: the window decides, not the input. */
export const SHEET = '(width < 640px)';

export const isSheet = () => matchMedia(SHEET).matches;

/** A box on the screen: a trigger's, a row's, or a pointer's point, whose sides meet. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The scale it grows from. */
const FROM = 0.95;

const reduced = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** --t-ui in milliseconds, and --ease, as tokens.css has them. */
function tokens() {
  if (typeof document === 'undefined')
    return { ms: 200, ease: 'cubic-bezier(0.22, 0.61, 0.24, 1)' };
  const css = getComputedStyle(document.documentElement);
  const t = css.getPropertyValue('--t-ui').trim();
  const ms = t.endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000;
  return {
    ms: Number.isFinite(ms) ? ms : 200,
    ease: css.getPropertyValue('--ease').trim() || 'cubic-bezier(0.22, 0.61, 0.24, 1)',
  };
}

/**
 * What `el` is in, grown to its size at once: measured while a popover around it still grows,
 * what is fixed in it would hang from the popover, not the screen.
 */
export function settleAround(el: Element) {
  for (const a of document.getAnimations()) {
    const target = (a.effect as KeyframeEffect | null)?.target;
    if (target && target !== el && target.contains(el)) a.finish();
  }
}

export const pointBox = (x: number, y: number): Box => ({ left: x, top: y, right: x, bottom: y });

/** Where a popup grows from, in its own coordinates: its edge that meets `from`, at `from`'s middle. */
export function originOf(box: Box, from: Box) {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const clamp = (v: number, hi: number) => Math.min(Math.max(v, 0), hi);
  const below = box.top >= from.bottom - 2;
  const above = box.bottom <= from.top + 2;
  const beside = !below && !above;
  return {
    x:
      beside && box.left >= from.right - 2
        ? 0
        : beside && box.right <= from.left + 2
          ? w
          : clamp((from.left + from.right) / 2 - box.left, w),
    y: below ? 0 : above ? h : clamp((from.top + from.bottom) / 2 - box.top, h),
  };
}

/**
 * `el`, where it now is (`box`), grows out of `from`. No fill: once grown its transform is none
 * again, so what is fixed inside it (a submenu, Share's level menu) places itself by the screen.
 */
export function grow(el: HTMLElement, box: Box, from: Box) {
  if (!el.animate) return;
  const { ms, ease } = tokens();
  if (reduced())
    return void el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: ease });
  const o = originOf(box, from);
  el.style.transformOrigin = `${o.x}px ${o.y}px`;
  el.animate(
    [
      { opacity: 0, transform: `scale(${FROM})` },
      { opacity: 1, transform: 'none' },
    ],
    { duration: ms, easing: ease },
  );
}

/** `el` grown out of `from` where it was drawn, as a popover placed by CSS is. */
export function growHere(el: HTMLElement, from: Box) {
  grow(el, el.getBoundingClientRect(), from);
}

/** A dialog appearing in place, from 96%, as it belongs to no control; its scrim fades in with it. */
export function appear(el: HTMLElement) {
  if (!el.animate) return;
  const { ms, ease } = tokens();
  const backdrop = { duration: ms, easing: ease, pseudoElement: '::backdrop' };
  try {
    el.animate([{ opacity: 0 }, { opacity: 1 }], backdrop);
  } catch {
    // A browser that can't animate a ::backdrop shows it at once.
  }
  if (reduced())
    return void el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: ease });
  el.style.transformOrigin = 'center';
  el.animate(
    [
      { opacity: 0, transform: 'scale(0.96)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: ms, easing: ease },
  );
}

/**
 * A dialog going, which has shut already, so what it asked for happens at once: a copy of it over
 * a copy of its scrim, which takes no pointer, focus or reader, fades in half the time and goes.
 * `scrim: false` for one that had none, so the page doesn't flash dim as it goes.
 */
export function fadeAway(el: HTMLElement, { scrim = true }: { scrim?: boolean } = {}) {
  if (!el.animate) return;
  const { ms, ease } = tokens();
  const box = el.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  Object.assign(layer.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '60',
    pointerEvents: 'none',
    background: scrim ? 'var(--scrim)' : 'transparent',
  });
  const copy = el.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll('[id]')]) node.removeAttribute('id');
  // Still [open] (its own layout may hang on that), but not modal: the layer takes it out of reach.
  Object.assign(copy.style, {
    position: 'fixed',
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    margin: '0',
    maxHeight: 'none',
    overflow: 'hidden',
  });
  layer.append(copy);
  document.body.append(layer);
  // Scrolled where it was, and what scrolls in it too.
  copy.scrollTop = el.scrollTop;
  const from = el.querySelectorAll('*');
  const to = copy.querySelectorAll('*');
  from.forEach((node, i) => {
    if (node.scrollTop || node.scrollLeft) {
      to[i]!.scrollTop = node.scrollTop;
      to[i]!.scrollLeft = node.scrollLeft;
    }
  });
  const gone = () => layer.remove();
  layer
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms / 2, easing: ease })
    .finished.then(gone, gone);
}

/** What Svelte's `animate:flip`, `in:fade` and `out:fade` take for rows coming and going in a list. */
export function rows() {
  const { ms } = tokens();
  return {
    flip: { duration: reduced() ? 0 : ms, easing: cubicOut },
    in: { duration: ms },
    out: { duration: ms / 2 },
    /** A bar rising from the foot (Svelte's `fly`): under reduced motion, only fading in. */
    rise: { y: reduced() ? 0 : 16, duration: ms },
  };
}

export function rise(el: HTMLElement) {
  if (!el.animate) return;
  const { ms, ease } = tokens();
  el.animate(
    reduced()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ transform: 'translateY(100%)' }, { transform: 'none' }],
    {
      duration: ms,
      easing: ease,
    },
  );
}

export function dim(el: HTMLElement) {
  if (!el.animate) return;
  const { ms, ease } = tokens();
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: ease });
}

/** What a sheet shows, swapped in place: in from the right going in, from the left coming back. */
export function slide(els: Iterable<Element>, back: boolean) {
  const { ms, ease } = tokens();
  const keys = reduced()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [
        { opacity: 0, transform: `translateX(${back ? -24 : 24}px)` },
        { opacity: 1, transform: 'none' },
      ];
  for (const el of els) (el as HTMLElement).animate?.(keys, { duration: ms, easing: ease });
}

/** The transition it closes with (`out:vanish`): a fade in half the time; a sheet sinks instead. */
export function vanish(el: Element, { sheet = false }: { sheet?: boolean } = {}): TransitionConfig {
  const { ms } = tokens();
  const transform = getComputedStyle(el).transform;
  const pulled =
    transform && transform !== 'none' && typeof DOMMatrixReadOnly === 'function'
      ? new DOMMatrixReadOnly(transform).m42
      : 0;
  const sink = sheet && !reduced();
  return {
    duration: ms / 2,
    easing: cubicOut,
    // A sheet pulled part way down sinks on from there.
    css: (t) =>
      sink ? `transform: translateY(calc(${(1 - t) * 100}% + ${t * pulled}px))` : `opacity: ${t}`,
  };
}

/** Past this much of its height, a sheet pulled down closes; short of it, it springs back. */
const PULL = 1 / 4;
/** A flick: faster than this, px/ms, at release, closes it however short the pull. */
const FLICK = 0.4;
/** A finger still this long, ms, before it lets go made no flick, however fast it moved before. */
const HELD = 100;

/** Touches a sheet has taken, which a sheet around it (the one its menu opened from) lets be. */
const taken = new WeakSet<Event>();

/**
 * A sheet that a finger pulls down from its top closes, while it is scrolled to its start. Past
 * PULL of its height, or on a flick, `close` is called with the sheet where the finger left it
 * (vanish and sink take it from there); short of that, it springs back. Returns what takes it off.
 */
export function pullToClose(sheet: HTMLElement, close: () => void): () => void {
  let pull: { y: number; at: number; dy: number; v: number } | null = null;
  const back = () => {
    const from = sheet.style.transform;
    sheet.style.transform = '';
    if (reduced() || !from) return;
    const { ms, ease } = tokens();
    sheet.animate?.([{ transform: from }, { transform: 'none' }], {
      duration: ms / 2,
      easing: ease,
    });
  };
  const start = (e: TouchEvent) => {
    // A second finger ends a pull under way: the sheet goes back.
    if (pull && pull.dy > 0) back();
    // Scrolled to its start, and so is every list in it the finger is on: a pull there scrolls it.
    let top = sheet.scrollTop <= 0;
    for (let el = e.target as Element | null; top && el && el !== sheet; el = el.parentElement)
      top = el.scrollTop <= 0;
    pull =
      !taken.has(e) && top && e.touches.length === 1
        ? { y: e.touches[0]!.clientY, at: performance.now(), dy: 0, v: 0 }
        : null;
    taken.add(e);
  };
  const move = (e: TouchEvent) => {
    if (!pull) return;
    const dy = e.touches[0]!.clientY - pull.y;
    // Up first: the list's own scroll.
    if (dy <= 0 && pull.dy <= 0) return void (pull = null);
    e.preventDefault();
    // The finger's speed as it goes, for a flick: the last move's, not the whole pull's.
    const now = performance.now();
    pull.v = (Math.max(0, dy) - pull.dy) / Math.max(1, now - pull.at);
    pull.at = now;
    pull.dy = Math.max(0, dy);
    sheet.style.transform = `translateY(${pull.dy}px)`;
  };
  const end = () => {
    if (!pull) return;
    const { dy, at } = pull;
    const v = performance.now() - at > HELD ? 0 : pull.v;
    pull = null;
    if (dy <= 0) return;
    if (dy > sheet.offsetHeight * PULL || v > FLICK) return close();
    back();
  };
  sheet.addEventListener('touchstart', start, { passive: true });
  sheet.addEventListener('touchmove', move, { passive: false });
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
  return () => {
    sheet.removeEventListener('touchstart', start);
    sheet.removeEventListener('touchmove', move);
    sheet.removeEventListener('touchend', end);
    sheet.removeEventListener('touchcancel', end);
  };
}

/** A sheet sinking back to the foot from where it is. For one drawn without Svelte's `out:vanish`. */
export function sink(el: HTMLElement): Animation | undefined {
  if (!el.animate) return undefined;
  const { ms, ease } = tokens();
  const from = el.style.transform || 'none';
  el.style.transform = '';
  return el.animate(
    reduced()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: from }, { transform: 'translateY(100%)' }],
    { duration: ms / 2, easing: ease },
  );
}

/** Something that grew fading out, in half of --t-ui. For a popup drawn without `out:vanish`. */
export function fade(el: HTMLElement): Animation | undefined {
  if (!el.animate) return undefined;
  const { ms, ease } = tokens();
  return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms / 2, easing: ease });
}
