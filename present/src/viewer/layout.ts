/**
 * How the presenter's view divides its screen: Now and the notes on the left, the time, Next and
 * the scenes on the right. The choice stays, in this browser, for every deck.
 */
export interface Layout {
  /** The left column's share of the width; 0 fits it to the slide. */
  left: number;
  /** The slide's share of the left column's height; 1 fits it, as wide as the column. */
  slide: number;
  /** In pixels: one of NOTE_SIZES. */
  notes: number;
  /** Next's share of the right column's height, its caption with it; 1 fits it to the column. */
  next: number;
}

export const DEFAULT_LAYOUT: Layout = { left: 0, slide: 1, notes: 24, next: 1 };
export const NOTE_SIZES = [16, 18, 20, 24, 28, 32, 40];
/** A divider's width: it is dragged from anywhere across it. */
export const GUTTER = 18;
/** Room kept for the notes: their heading, and nine lines at the default size. */
export const NOTES_ROOM = 40 + 9 * 24 * 1.5;
const KEY = 'tobos:presenter-layout';
/** The left column's share, fitted: no more than LEFT_FITTED_MOST, so Next keeps room worth looking at. */
const LEFT_LEAST = 0.45;
const LEFT_FITTED_MOST = 0.62;
const LEFT_MOST = 0.8;
const LEFT_DRAGGED_LEAST = 1 - LEFT_MOST;
const SLIDE_LEAST = 0.3;
const SLIDE_MOST = 0.8;
const NEXT_LEAST = 0.2;
const NEXT_MOST = 0.95;

const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

export function loadLayout(storage: Pick<Storage, 'getItem'> | undefined): Layout {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? '{}') as Partial<Layout>;
    const number = (x: unknown, low: number, high: number) =>
      typeof x === 'number' && x >= low && x <= high ? x : undefined;
    return {
      left: number(saved.left, 0, LEFT_MOST) ?? DEFAULT_LAYOUT.left,
      slide: number(saved.slide, SLIDE_LEAST, 1) ?? DEFAULT_LAYOUT.slide,
      notes: NOTE_SIZES.includes(saved.notes as number) ? saved.notes! : DEFAULT_LAYOUT.notes,
      next: number(saved.next, NEXT_LEAST, 1) ?? DEFAULT_LAYOUT.next,
    };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(storage: Pick<Storage, 'setItem'> | undefined, layout: Layout) {
  try {
    storage?.setItem(KEY, JSON.stringify(layout));
  } catch {
    // Storage refused, as in a private window: the layout holds until the page goes.
  }
}

const ANIMATE_KEY = 'tobos:presenter-animate';

/** Whether the audience plays the animations, as last set in this browser: on unless turned off. */
export function loadAnimate(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(ANIMATE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveAnimate(storage: Pick<Storage, 'setItem'> | undefined, on: boolean) {
  try {
    storage?.setItem(ANIMATE_KEY, String(on));
  } catch {
    // Storage refused: the choice holds until the page goes.
  }
}

export function noteSize(size: number, by: 1 | -1): number {
  return NOTE_SIZES[clamp(NOTE_SIZES.indexOf(size) + by, 0, NOTE_SIZES.length - 1)]!;
}

export interface Arranged {
  left: number;
  pane: number;
  /** The height at which Now's slide fills the column's width: the most it takes. */
  fullSlide: number;
  next: number;
  /**
   * Next is as wide as Now, laid out as it comes, and would be larger without: the first divider
   * dragged sets Next's height where it is, so Next doesn't jump to fill its column (holdNext).
   */
  held: boolean;
}

/** The scenes' least height under Next: three rows, and the divider between them. */
export const LIST_LEAST = 150 + GUTTER;

/**
 * Sizes for a main area `width` by `height`, Now's label `label` high and Next's `nextLabel` (each
 * with its gap). The slide gets the height the notes leave, or the height its divider was dragged
 * to, and the left column is as wide as that slide, so no empty ground opens beside it.
 */
export function arrange(
  layout: Layout,
  {
    width,
    height,
    label,
    notes,
    nextLabel = 0,
  }: { width: number; height: number; label: number; notes: boolean; nextLabel?: number },
): Arranged {
  const room = notes ? Math.min(NOTES_ROOM, 0.45 * height) + GUTTER / 2 : 0;
  const dragged = notes && layout.slide < 1 ? layout.slide * height - GUTTER / 2 : undefined;
  const fitted = clamp(
    ((((dragged ?? height - room) - label) * 16) / 9 + GUTTER / 2) / width,
    LEFT_LEAST,
    dragged === undefined ? LEFT_FITTED_MOST : LEFT_MOST,
  );
  // A column dragged wider has the slide grow into the notes' room, as far as one dragged would.
  const most = !notes ? height : layout.left ? SLIDE_MOST * height - GUTTER / 2 : height - room;
  const left = Math.max(0, (layout.left || fitted) * width - GUTTER / 2);
  const fullSlide = label + (left * 9) / 16;
  const pane = !notes
    ? height
    : dragged === undefined
      ? clamp(fullSlide, SLIDE_LEAST * height, most)
      : Math.min(dragged, fullSlide);
  const now = Math.min(left, ((pane - label) * 16) / 9);
  // Laid out as it comes, Next goes no wider than Now; a divider dragged, it takes what it was given.
  const given = layout.left || layout.next < 1 || (notes && layout.slide < 1) ? Infinity : now;
  const tallest =
    Math.min(layout.next < 1 ? layout.next * height - GUTTER / 2 : height, height - LIST_LEAST) -
    nextLabel;
  const free = Math.min(width - left - GUTTER, (tallest * 16) / 9);
  const next = Math.min(given, free);
  return {
    left,
    pane: Math.max(0, pane),
    fullSlide,
    next: Math.max(0, next),
    held: given < free,
  };
}

export const dragLeft = (x: number, width: number) =>
  clamp(x / width, LEFT_DRAGGED_LEAST, LEFT_MOST);

export const dragNext = (y: number, height: number) => clamp(y / height, NEXT_LEAST, NEXT_MOST);

export const dragSlide = (y: number, height: number) => clamp(y / height, SLIDE_LEAST, SLIDE_MOST);
