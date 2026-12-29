import type { Letterbox } from '../letterbox.ts';

/** How far a pinch enlarges the slide: as far as Safari's own. */
const MOST = 5;

/** What a finger moves itself, on an enlarged slide too. */
const DRAGGED = '[data-interactive], input, select, textarea';

let zoomed = false;
let fingers = false;

/** The slide is enlarged by a pinch, ours or the browser's: a finger moves it, and swipes nothing. */
export const enlarged = () => zoomed || (window.visualViewport?.scale ?? 1) > 1.01;
/** Two fingers are down, or were in this touch: none of them taps. */
export const pinching = () => fingers;

/** Safari on a phone or tablet, and every browser there on iOS. A Mac has gestures, but no touch. */
const isTouchSafari = () => 'ongesturestart' in window && navigator.maxTouchPoints > 1;

/** Whether what is touched, or something it is in, keeps every gesture for itself. */
function keepsTouch(target: Element, within: HTMLElement): boolean {
  for (let at: Element | null = target; at && at !== within; at = at.parentElement)
    if (getComputedStyle(at).touchAction === 'none') return true;
  return false;
}

/** Two touches' middle and how far apart they are, in `box`. */
function between(touches: TouchList, box: DOMRect) {
  const [a, b] = [touches[0]!, touches[1]!];
  return {
    x: (a.clientX + b.clientX) / 2 - box.left,
    y: (a.clientY + b.clientY) / 2 - box.top,
    apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
  };
}

/**
 * On an iPhone or iPad a pinch enlarges the slide, not the page. Safari redraws a zoomed page's
 * layers at the size they have before the stage's scale, 1920 × 1080 times the zoom: a few that
 * cover the slide took so much memory that it killed the page. Our own zoom is part of the
 * stage's scale, so the layers stay as they are, and nothing on the slide is laid out anew.
 */
export function pinchZoom(container: HTMLElement, box: Letterbox): void {
  if (!isTouchSafari()) return;
  document.documentElement.classList.add('tobos-own-zoom');
  let pinch: { zoom: number; x: number; y: number; apart: number } | null = null;
  let drag: { x: number; y: number } | null = null;

  const look = (zoom: number, x: number, y: number) => {
    box.look({ zoom, x, y });
    zoomed = box.at.zoom > 1.01;
  };
  const hold = (touch: Touch) => {
    if (zoomed) drag = { x: touch.clientX - box.at.x, y: touch.clientY - box.at.y };
  };
  const onStart = (event: TouchEvent) => {
    drag = pinch = null;
    const target = event.target as Element;
    // A scene that takes the fingers itself keeps them.
    if (event.defaultPrevented || keepsTouch(target, container)) return;
    if (event.touches.length === 2) {
      fingers = true;
      event.preventDefault();
      const at = between(event.touches, container.getBoundingClientRect());
      const { zoom, x, y } = box.at;
      // The spot of the slide between the fingers, which stays between them.
      pinch = { zoom, x: (at.x - x) / zoom, y: (at.y - y) / zoom, apart: at.apart };
    } else if (event.touches.length === 1) {
      fingers = false;
      if (container.contains(target) && !target.closest(DRAGGED)) hold(event.touches[0]!);
    }
  };
  const onMove = (event: TouchEvent) => {
    if (event.defaultPrevented) return;
    if (pinch && event.touches.length === 2) {
      event.preventDefault();
      const at = between(event.touches, container.getBoundingClientRect());
      const zoom = Math.min(MOST, Math.max(1, (pinch.zoom * at.apart) / pinch.apart));
      look(zoom, at.x - pinch.x * zoom, at.y - pinch.y * zoom);
    } else if (drag && event.touches.length === 1) {
      event.preventDefault();
      const touch = event.touches[0]!;
      look(box.at.zoom, touch.clientX - drag.x, touch.clientY - drag.y);
    }
  };
  const onEnd = (event: TouchEvent) => {
    // The finger left of a pinch goes on to move the slide.
    if (pinch && event.touches.length === 1) hold(event.touches[0]!);
    else drag = null;
    pinch = null;
    // Once the touch's last events are through: a tap is told by them.
    if (!event.touches.length) setTimeout(() => (fingers = false));
  };
  document.addEventListener('touchstart', onStart, { passive: false });
  document.addEventListener('touchmove', onMove, { passive: false });
  document.addEventListener('touchend', onEnd);
  document.addEventListener('touchcancel', onEnd);
}
