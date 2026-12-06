/**
 * A tooltip: a few words about what the pointer rests on, on the menu's surface (VOICE.md, The
 * look: Tooltips; brand/system shows each kind). One rule sets when it comes: the less its trigger
 * says itself, the sooner. So each tooltip names its kind, never a number:
 *
 * - `point`   a mark alone, a step's dot or a chart's bar: 100ms.
 * - `name`    an icon alone, whose tooltip is its name: 300ms.
 * - `explain` words, which the tooltip adds to: why, when, who, or a key: 450ms. The default.
 * - `reveal`  a title cut short with …: 700ms, and only while it is cut. It lays the whole title
 *             over the cut one, in its own type, so the line reads on; it takes no part in the
 *             handover below, so a pointer sliding down a list doesn't light every row.
 *
 * Once one is open, or within WARM of one closing, the next shows at once, without motion, so a
 * row of icons is read by sliding along it. It opens as a menu does (grow.ts), from the edge that
 * meets its trigger, from 97%, in --t-state on --ease, and closes by fading in half that; under
 * reduced motion only the fades. Under its trigger, 8px off, above where there's no room, 12px
 * inside the window; or beside it, left or right (placement), as a menu's row says more; on a dark
 * ground (.on-ink) it turns over.
 *
 * It goes when the pointer leaves the trigger and the tooltip both (it may be moved onto: WCAG
 * 1.4.13), on a press, a scroll round the trigger, or Escape. A press takes it at once, unfaded:
 * what the press opens (a menu, Share) grows from under the trigger, where the tooltip is, and the
 * two fading across each other there read as a flicker. A name or an explanation shows at
 * once on keyboard focus (:focus-visible), and goes on blur. Never on a device that is touch alone:
 * what a tooltip says is said elsewhere too (an aria-label, the page, a menu's keys), so it is
 * never the only place. A name becomes the trigger's aria-label where it has none; an explanation
 * its description. A disabled control that explains itself is aria-disabled, as `disabled` takes
 * no focus and, in some browsers, no pointer.
 *
 * Used as an attachment: `{@attach tooltip({ kind: 'name', text: 'Close the search' })}`; with a
 * heading over the words (`heading`, `icon`) it says who sees what, as the scene's texts' tabs do.
 */

export type TooltipKind = 'point' | 'name' | 'explain' | 'reveal';

export interface TooltipOptions {
  /** Its words: for `reveal`, the whole title. */
  text: string;
  /** How much its trigger says itself, which sets how soon it comes. `explain` unless said. */
  kind?: TooltipKind;
  /** A key that does the same, after the words, as a keycap. */
  shortcut?: string;
  /** A line over the words, at 500, for a tooltip that says who sees what. */
  heading?: string;
  /** The heading's icon, as SVG markup (TOOLTIP_ICONS). */
  icon?: string;
  /**
   * Above or under the trigger, where there is room: under unless asked. Or beside it, left or
   * right, level with its middle, as a menu's row says more beside the menu and not over the rows
   * under it; on the other side where there's no room.
   */
  placement?: 'bottom' | 'top' | 'left' | 'right';
  /**
   * Beside: an element round the trigger whose edge it sits beyond rather than the trigger's, as
   * a menu's, for a row inside its padding. A selector, matched by closest(). While the pointer
   * is anywhere in it (a heading between rows, the gap under one), the tooltip stays, until
   * another row's takes over: one tooltip that follows the pointer down the list.
   */
  outside?: string;
  /** Centred on the trigger, or starting where it starts (a tab, so it stays in its column). */
  align?: 'center' | 'start';
}

/** How long the pointer rests on a trigger before its tooltip shows, by kind, in ms. */
export const REST: Record<TooltipKind, number> = {
  point: 100,
  name: 300,
  explain: 450,
  reveal: 700,
};
/** How soon after a tooltip closes the next one still shows at once, in ms. */
export const WARM = 300;
/** From the trigger, and from the window's edges, in px. */
const OFFSET = 8;
const EDGE = 12;
/** The scale it grows from: a little less than a menu's .95, as it is a little thing. */
const FROM = 0.97;

/** Lucide's lock and globe (ISC), at 12px and 1.5: the audiences Share names. */
const svg = (paths: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
export const TOOLTIP_ICONS = {
  lock: svg(
    '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  ),
  globe: svg(
    '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  ),
};

const touchOnly = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** --t-state in ms and --ease, as tokens.css has them. */
function motion(): { ms: number; ease: string } {
  const css = getComputedStyle(document.documentElement);
  const ms = parseFloat(css.getPropertyValue('--t-state')) * 1000;
  return {
    ms: Number.isFinite(ms) && ms > 0 ? ms : 120,
    ease: css.getPropertyValue('--ease').trim() || 'cubic-bezier(0.22, 0.61, 0.24, 1)',
  };
}

/**
 * The one tooltip open now (`hide(true)` takes it away at once, unfaded; `box` is where it is), and
 * when and of what kind the last one closed.
 */
let current: {
  hide: (atOnce?: boolean) => void;
  kind: TooltipKind;
  box: () => DOMRect | undefined;
} | null = null;
let closed = { at: -Infinity, kind: 'explain' as TooltipKind };
let ids = 0;

/** Whether a tooltip of this kind shows at once, as one is open or has just closed. */
function warm(kind: TooltipKind): boolean {
  if (kind === 'reveal') return false;
  if (current) return current.kind !== 'reveal';
  return closed.kind !== 'reveal' && performance.now() - closed.at < WARM;
}

/** Whether a title is cut short where it stands: on its one line, or after its last of several. */
const cut = (el: HTMLElement) =>
  el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5;

/**
 * The title a reveal shows whole: the trigger, or what in it is marked `data-cut`, where the
 * trigger is the row the pointer rests on and the title only a part of it.
 */
const titleIn = (trigger: HTMLElement) =>
  trigger.querySelector<HTMLElement>('[data-cut]') ?? trigger;

export function tooltip(options: TooltipOptions) {
  const kind = options.kind ?? 'explain';
  return (trigger: HTMLElement) => {
    // What a screen reader hears: a name as the trigger's label where it has none, anything else
    // but a whole title (the trigger holds it already) as its description.
    let said: HTMLElement | null = null;
    const described = trigger.getAttribute('aria-describedby');
    // A name is the label only of what has none: no aria-label, and no words of its own.
    const naming =
      (kind === 'name' || kind === 'point') &&
      !trigger.hasAttribute('aria-label') &&
      !trigger.hasAttribute('aria-labelledby') &&
      !trigger.textContent?.trim();
    if (naming) trigger.setAttribute('aria-label', options.text);
    // Anything else but a whole title (the trigger holds it already) is its description, unless
    // it only says the label again.
    else if (kind !== 'reveal' && options.text !== trigger.getAttribute('aria-label')) {
      said = document.createElement('span');
      said.id = `tooltip-${++ids}`;
      said.hidden = true;
      said.textContent = [options.heading, options.text].filter(Boolean).join(': ');
      if (options.shortcut)
        said.textContent += said.textContent ? ` (${options.shortcut})` : options.shortcut;
      document.body.append(said);
      trigger.setAttribute('aria-describedby', [described, said.id].filter(Boolean).join(' '));
    }

    let tip: HTMLElement | null = null;
    let waiting = 0;
    let moving: Animation | null = null;
    /** The last one, fading out: gone at once if this one shows again before it has. */
    let fading: HTMLElement | null = null;
    /** Escape put it away: not again until the pointer comes back, or the focus. */
    let dismissed = false;

    const build = () => {
      const el = document.createElement('div');
      el.className = `tooltip tooltip-${kind}`;
      if (options.heading) el.classList.add('tooltip-rich');
      if (trigger.closest('.on-ink')) el.classList.add('on-ink');
      el.setAttribute('aria-hidden', 'true');
      if (options.heading) {
        const head = document.createElement('span');
        head.className = 'tooltip-heading';
        head.innerHTML = options.icon ?? '';
        head.append(options.heading);
        el.append(head);
      }
      // A key alone after a button that says what it does: its words would repeat the label.
      if (options.text) {
        const words = document.createElement('span');
        words.className = 'tooltip-text';
        words.textContent = options.text;
        el.append(words);
      }
      if (options.shortcut) {
        const key = document.createElement('kbd');
        key.className = 'kbd';
        key.textContent = options.shortcut;
        el.append(key);
      }
      return el;
    };

    /**
     * Into the page. In a deck's viewer the system's rules hold only below an element marked as
     * chrome, never on it (chrome-style.ts's @scope): there the tooltip goes inside a host of its
     * own that carries the marks, and takes up no room.
     */
    const host = (el: HTMLElement) =>
      el.parentElement?.dataset.tooltipHost === undefined ? el : el.parentElement!;
    const mount = (el: HTMLElement) => {
      if (!trigger.closest('.tobos-chrome')) return document.body.append(el);
      const box = document.createElement('div');
      box.className = 'tobos-chrome';
      if (trigger.closest('.on-ink')) box.classList.add('on-ink');
      box.dataset.tooltipHost = '';
      box.style.display = 'contents';
      box.append(el);
      document.body.append(box);
    };
    const unmount = (el: HTMLElement) => host(el).remove();

    /** Under or over the trigger; a whole title over its cut one, in its type. */
    const place = (el: HTMLElement): 'top' | 'bottom' | 'left' | 'right' | 'over' => {
      const t = trigger.getBoundingClientRect();
      if (kind === 'reveal') {
        const title = titleIn(trigger);
        const t = title.getBoundingClientRect();
        const css = getComputedStyle(title);
        el.style.font = css.font;
        el.style.letterSpacing = css.letterSpacing;
        el.style.color = css.color;
        const padX = parseFloat(getComputedStyle(el).paddingLeft);
        const padY = parseFloat(getComputedStyle(el).paddingTop);
        const left = t.left + parseFloat(css.paddingLeft) - padX;
        // On its line as far as the window lets it; a title of several lines keeps its width.
        const lines = title.scrollHeight > title.clientHeight + 0.5;
        el.style.maxWidth = `${lines ? t.width + 2 * padX : Math.max(t.width + 2 * padX, innerWidth - EDGE - left)}px`;
        el.style.left = `${Math.round(left)}px`;
        // The text's first line on the title's: the trigger's line box, less the tooltip's padding.
        el.style.top = `${Math.round(t.top + parseFloat(css.paddingTop) - padY)}px`;
        return 'over';
      }
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (options.placement === 'left' || options.placement === 'right') {
        const o =
          (options.outside && trigger.closest(options.outside)?.getBoundingClientRect()) || t;
        const beside = {
          left: o.left - OFFSET - EDGE,
          right: innerWidth - EDGE - (o.right + OFFSET),
        };
        const want = options.placement;
        const other = want === 'left' ? 'right' : 'left';
        const side = beside[want] >= w || beside[want] >= beside[other] ? want : other;
        const top = t.top + t.height / 2 - h / 2;
        el.style.left = `${Math.round(side === 'left' ? o.left - OFFSET - w : o.right + OFFSET)}px`;
        el.style.top = `${Math.round(Math.min(Math.max(EDGE, top), innerHeight - EDGE - h))}px`;
        return side;
      }
      const room = { bottom: innerHeight - EDGE - (t.bottom + OFFSET), top: t.top - OFFSET - EDGE };
      const want = options.placement ?? 'bottom';
      const other = want === 'bottom' ? 'top' : 'bottom';
      const side = room[want] >= h || room[want] >= room[other] ? want : other;
      const from = options.align === 'start' ? t.left : t.left + t.width / 2 - w / 2;
      const left = Math.min(Math.max(EDGE, from), innerWidth - EDGE - w);
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(side === 'bottom' ? t.bottom + OFFSET : t.top - OFFSET - h)}px`;
      return side;
    };

    const show = (atOnce: boolean) => {
      clearTimeout(waiting);
      waiting = 0;
      if (tip || dismissed || !trigger.isConnected) return;
      if (kind === 'reveal' && !cut(titleIn(trigger))) return;
      // Beside a menu, taking over from one still open as the pointer goes down its rows: that
      // one goes at once, and this one comes from where it was, so the two read as one tooltip
      // moving with the pointer, not one fading as the other appears.
      const beside = options.placement === 'left' || options.placement === 'right';
      const from = beside && current?.kind === kind ? current.box() : undefined;
      current?.hide(Boolean(from));
      tip = build();
      if (fading) unmount(fading);
      fading = null;
      mount(tip);
      // In the top layer, over a modal dialog too (the answers' cut options), as a popover.
      if ('showPopover' in tip) {
        tip.popover = 'manual';
        tip.showPopover();
      }
      const side = place(tip);
      moving?.cancel();
      moving = null;
      if (from && !still()) {
        const to = tip.getBoundingClientRect();
        const { ms, ease } = motion();
        moving = tip.animate(
          [
            { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` },
            { transform: 'none' },
          ],
          { duration: ms, easing: ease },
        );
      } else if (!atOnce) {
        const { ms, ease } = motion();
        const grows = !still() && side !== 'over';
        // From the edge that meets the trigger.
        tip.style.transformOrigin =
          side === 'left'
            ? '100% 50%'
            : side === 'right'
              ? '0 50%'
              : `${options.align === 'start' ? '0' : '50%'} ${side === 'bottom' ? '0' : '100%'}`;
        moving = tip.animate(
          [
            { opacity: 0, transform: grows ? `scale(${FROM})` : 'none' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: ms, easing: ease },
        );
      }
      current = { hide, kind, box: () => tip?.getBoundingClientRect() };
      addEventListener('scroll', scrolled, { capture: true, passive: true });
      addEventListener('pointermove', roams, { passive: true });
      addEventListener('pointerdown', pressed, { capture: true });
      addEventListener('keydown', escaped, { capture: true });
    };

    function hide(atOnce?: unknown) {
      clearTimeout(waiting);
      waiting = 0;
      const el = tip;
      if (!el) return;
      tip = null;
      if (current?.hide === hide) current = null;
      closed = { at: performance.now(), kind };
      removeEventListener('scroll', scrolled, { capture: true });
      removeEventListener('pointermove', roams);
      removeEventListener('pointerdown', pressed, { capture: true });
      removeEventListener('keydown', escaped, { capture: true });
      moving?.cancel();
      // Handed over (show's), gone now, the next one moving from where it was; or pressed.
      if (atOnce === true) {
        moving = null;
        unmount(el);
        return;
      }
      const { ms, ease } = motion();
      moving = el.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: ms / 2,
        easing: ease,
        fill: 'forwards',
      });
      fading = el;
      // Finished, or cancelled by another shown meanwhile, it goes.
      moving.onfinish = moving.oncancel = () => {
        unmount(el);
        if (fading === el) fading = null;
      };
    }

    /** A press anywhere: gone at once, so it doesn't fade across what the press opens. */
    const pressed = () => hide(true);

    // The pointer may cross from the trigger onto the tooltip (WCAG 1.4.13): it stays while the
    // pointer is anywhere in the box round the two, which takes no pointer itself, so a press
    // still reaches what is under it.
    const roams = (event: PointerEvent) => {
      if (!tip || event.pointerType === 'touch') return;
      const a = trigger.getBoundingClientRect();
      const b = tip.getBoundingClientRect();
      // Anywhere in the menu round its row, it stays, till another row's takes over; but over a
      // row with nothing to say, it goes: it would be read as that row's.
      const menu = options.outside && trigger.closest(options.outside)?.getBoundingClientRect();
      const within = (r: DOMRect) =>
        event.clientX >= r.left &&
        event.clientX <= r.right &&
        event.clientY >= r.top &&
        event.clientY <= r.bottom;
      if (menu && within(menu)) {
        const row = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('a, button, [role^="menuitem"]');
        if (!row || row === trigger || row.dataset.tooltip !== undefined) return;
        return hide();
      }
      const inside =
        event.clientX >= Math.min(a.left, b.left) &&
        event.clientX <= Math.max(a.right, b.right) &&
        event.clientY >= Math.min(a.top, b.top) &&
        event.clientY <= Math.max(a.bottom, b.bottom);
      if (!inside) hide();
    };

    const scrolled = (event: Event) => {
      const target = event.target;
      if (
        target === document ||
        target === window ||
        (target instanceof Node && target.contains(trigger))
      )
        hide();
    };

    const escaped = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !tip) return;
      // Its own Escape: what else listens for one (a menu, a dialog) doesn't close as well; a
      // <dialog> closes by the key's default, not by a listener, so that is prevented too. Beside
      // a menu's row it is the menu's: the key closes both.
      if (!options.outside) {
        event.stopPropagation();
        event.preventDefault();
      }
      dismissed = true;
      hide();
    };

    const entered = (event: PointerEvent) => {
      dismissed = false;
      if (event.pointerType === 'touch' || touchOnly() || tip) return;
      if (warm(kind)) return show(true);
      clearTimeout(waiting);
      waiting = window.setTimeout(() => show(false), REST[kind]);
    };
    // Until it shows, the wait starts again while the pointer moves: it counts from rest.
    const moved = (event: PointerEvent) => {
      if (!waiting || event.pointerType === 'touch') return;
      clearTimeout(waiting);
      waiting = window.setTimeout(() => show(false), REST[kind]);
    };
    const left = () => {
      // The tooltip's own box keeps it (roams); before it shows, leaving ends the wait.
      if (!tip) {
        clearTimeout(waiting);
        waiting = 0;
      }
    };
    const focused = () => {
      if (kind === 'reveal' || kind === 'point' || !trigger.matches(':focus-visible')) return;
      dismissed = false;
      show(true);
    };

    // Marked, so a tooltip beside a menu knows a row that has one of its own (roams).
    trigger.dataset.tooltip = '';
    trigger.addEventListener('pointerenter', entered);
    trigger.addEventListener('pointermove', moved);
    trigger.addEventListener('pointerleave', left);
    trigger.addEventListener('focus', focused);
    trigger.addEventListener('blur', hide);
    return () => {
      hide();
      delete trigger.dataset.tooltip;
      if (fading) unmount(fading);
      said?.remove();
      trigger.removeEventListener('pointerenter', entered);
      trigger.removeEventListener('pointermove', moved);
      trigger.removeEventListener('pointerleave', left);
      trigger.removeEventListener('focus', focused);
      trigger.removeEventListener('blur', hide);
      if (said) {
        if (described) trigger.setAttribute('aria-describedby', described);
        else trigger.removeAttribute('aria-describedby');
      }
      // Only the label it gave, if nothing has changed it since.
      if (naming && trigger.getAttribute('aria-label') === options.text)
        trigger.removeAttribute('aria-label');
    };
  };
}

/** Where code builds its own elements (a share link's chrome): one tooltip per element, replaced. */
const set = new WeakMap<HTMLElement, () => void>();
export const hasTooltip = (element: HTMLElement): boolean => set.has(element);
export function setTooltip(element: HTMLElement, options: TooltipOptions | null): void {
  set.get(element)?.();
  set.delete(element);
  if (options) set.set(element, tooltip(options)(element));
}
