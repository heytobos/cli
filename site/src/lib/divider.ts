/**
 * A divider: the line between two areas that sets how large each is (system.css's .divider), a
 * window splitter as WAI-ARIA has it, a separator that takes the focus and moves. Dragged, it
 * follows the pointer, once a frame however often the pointer moves; in focus, the arrows move
 * it a step; a double click, or Enter, puts it back where it has somewhere to go
 * back to. What it sets, and how far it may go, is its owner's: it is told where it was put, and
 * handed its element, for the room it lies in.
 *
 * `divider(options)` is an attachment, for `{@attach}` or called with the element; what it
 * returns takes it off again. The element says the rest itself: the class `divider`, its
 * `role="separator"`, `aria-orientation` and `tabindex="0"`, its `aria-label` and `aria-valuenow`,
 * a tooltip.
 */
export interface Divider {
  /**
   * Which way it lies: 'horizontal' across, between what is above and below it, moving up and
   * down; 'vertical' between what is left and right of it. As `aria-orientation` has it.
   */
  orientation: 'horizontal' | 'vertical';
  /** Taken hold of, its middle at `at`, in the window's pixels along the way it moves. */
  start?: (at: number, el: HTMLElement) => void;
  /** Dragged: its middle goes to `at`. */
  move: (at: number, el: HTMLElement) => void;
  /** Let go, after the last move. */
  end?: () => void;
  /** A step by keyboard: -1 up or left, 1 down or right. */
  nudge: (by: -1 | 1, el: HTMLElement) => void;
  /** Back to where it starts, on a double click or Enter. Without it, neither does anything. */
  reset?: () => void;
}

/** In focus, every arrow is the divider's: none moves what the page's keys move. */
const KEYS: Record<string, -1 | 1> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

export function divider(options: Divider): (el: HTMLElement) => () => void {
  return (el) => {
    const { orientation } = options;
    const across = orientation === 'horizontal';
    const html = el.ownerDocument.documentElement;
    /** While dragged, the whole page has its cursor and selects nothing (system.css). */
    const dragging = across ? 'dividing-across' : 'dividing-along';

    /** Ends the drag under way, if any. */
    let drop = () => {};

    const down = (event: PointerEvent) => {
      // One pointer drags it at a time: a second finger on it starts nothing.
      if (event.button > 0 || 'dragging' in el.dataset) return;
      const own = el.getBoundingClientRect();
      const where = (e: PointerEvent) => (across ? e.clientY : e.clientX);
      // Where on the divider it was taken hold of, so it doesn't jump to put its middle there.
      const held = across
        ? event.clientY - own.top - own.height / 2
        : event.clientX - own.left - own.width / 2;
      el.setPointerCapture(event.pointerId);
      html.classList.add(dragging);
      el.dataset.dragging = '';
      options.start?.(where(event) - held, el);
      let frame = 0;
      let latest = event;
      const onMove = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        latest = e;
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          options.move(where(latest) - held, el);
        });
      };
      // Let go, cancelled, or the capture lost any other way: the drag ends.
      const stop = () => {
        cancelAnimationFrame(frame);
        frame = 0;
        html.classList.remove(dragging);
        delete el.dataset.dragging;
        // A click on a divider focuses it; the arrows are the page's again once it is let go.
        el.blur();
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('lostpointercapture', onUp);
        drop = () => {};
      };
      const onUp = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        stop();
        // Where it was let go, the frame not yet drawn; a click without a move changes nothing.
        if (latest !== event) options.move(where(latest) - held, el);
        options.end?.();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('lostpointercapture', onUp);
      // Taken off the page mid-drag, it only lets go: there is nothing left to place.
      drop = stop;
    };

    const dblclick = () => options.reset?.();

    // In focus, its arrows move the divider, not what the page's keys move; Enter and Space are
    // its own too, as a button's are, so neither reaches the page's shortcuts.
    const keydown = (event: KeyboardEvent) => {
      const by = event.key === 'Enter' || event.key === ' ' ? 0 : KEYS[event.key];
      if (by === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (by) options.nudge(by, el);
      else if (event.key === 'Enter') options.reset?.();
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('dblclick', dblclick);
    el.addEventListener('keydown', keydown);
    return () => {
      drop();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('dblclick', dblclick);
      el.removeEventListener('keydown', keydown);
    };
  };
}
