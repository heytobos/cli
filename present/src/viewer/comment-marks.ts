/**
 * Comments on the slides, as the viewer sees to them: the words a mark is on, read in the deck
 * page's preview when the person makes it; and in the render view, the mark drawn on the slide
 * and the slide cropped round it, for their AI's picture of it.
 */
import { STAGE_HEIGHT, STAGE_WIDTH } from '../letterbox.ts';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A comment's mark, in the stage's pixels: an area, or a point (and what it is on, `target`). */
export interface Mark extends Box {
  kind: 'area' | 'point';
  /** Its number, drawn beside it. */
  n?: number;
  target?: Box;
}

export interface Words {
  inside: string[];
  edge: string[];
  target?: Box;
}

const MOST = 12;
const LONGEST = 160;

/** What is shown on the stage and has text or is a picture, from top to bottom. */
function shown(element: Element): boolean {
  const check = (element as HTMLElement).checkVisibility;
  return check ? check.call(element, { opacityProperty: true, visibilityProperty: true }) : true;
}

const INLINE = new Set(['inline', 'inline-block', 'inline-flex', 'contents', 'ruby']);

/** The nearest block a text sits in: what reads as one line or paragraph on the slide. */
function blockOf(element: Element, stage: Element): Element {
  let at: Element | null = element;
  while (at && at !== stage) {
    if (!INLINE.has(getComputedStyle(at).display)) return at;
    at = at.parentElement;
  }
  return element;
}

const tidy = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > LONGEST ? `${one.slice(0, LONGEST - 1)}…` : one;
};

/** A picture's name for the AI: its file in media/, else what it says it shows. */
function pictureOf(element: Element): string | null {
  if (element instanceof HTMLImageElement || element instanceof HTMLVideoElement) {
    const src = element.currentSrc || element.getAttribute('src') || '';
    const raw = src.split(/[?#]/)[0]!.split('/').pop() ?? '';
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      // A malformed escape stays as written rather than dropping the slide's words.
    }
    const alt = element.getAttribute('alt') || element.getAttribute('aria-label');
    const kind = element instanceof HTMLVideoElement ? 'video' : 'image';
    return `[${kind}${name ? ` ${name}` : ''}${alt ? `: ${tidy(alt)}` : ''}]`;
  }
  if (element instanceof SVGSVGElement) {
    const label = element.getAttribute('aria-label') || element.querySelector('title')?.textContent;
    return label ? `[graphic: ${tidy(label)}]` : null;
  }
  return null;
}

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h);
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * What the slide on `stage` has under `mark`: the texts and pictures wholly (mostly) inside an
 * area, and those its edge cuts through; for a point, what it is on, and what is near it.
 */
export function wordsUnder(stage: HTMLElement, mark: Mark): Words {
  const frame = stage.getBoundingClientRect();
  const scale = frame.width / STAGE_WIDTH || 1;
  const toStage = (r: DOMRect): Box => ({
    x: (r.left - frame.left) / scale,
    y: (r.top - frame.top) / scale,
    w: r.width / scale,
    h: r.height / scale,
  });

  // Cached across sibling text nodes so style and visibility are read once per element.
  const visible = new Map<Element, boolean>();
  const isShown = (el: Element) => {
    let ok = visible.get(el);
    if (ok === undefined) visible.set(el, (ok = shown(el)));
    return ok;
  };
  const blockCache = new Map<Element, Element>();
  const blockFor = (el: Element) => {
    let found = blockCache.get(el);
    if (!found) blockCache.set(el, (found = blockOf(el, stage)));
    return found;
  };

  // Each block's text and where its lines are, and each picture.
  const blocks = new Map<Element, { text: string; rects: Box[] }>();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !isShown(parent)) continue;
    // Empty, as an interpolation of nothing leaves it: nothing between the words either side.
    if (!node.textContent) continue;
    // Only a space: one between the words either side of it, in the block that has them.
    if (!node.textContent.trim()) {
      const entry = blocks.get(blockFor(parent));
      if (entry && !entry.text.endsWith(' ')) entry.text += ' ';
      continue;
    }
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].map(toStage).filter((r) => area(r) > 0);
    if (!rects.length) continue;
    const block = blockFor(parent);
    const entry = blocks.get(block) ?? { text: '', rects: [] };
    entry.text += node.textContent;
    entry.rects.push(...rects);
    blocks.set(block, entry);
  }
  for (const element of stage.querySelectorAll('img, video, svg')) {
    if (element.tagName.toLowerCase() === 'svg' && element.parentElement?.closest('svg')) continue;
    const name = pictureOf(element);
    if (!name || !isShown(element)) continue;
    const box = toStage(element.getBoundingClientRect());
    if (area(box) > 0) blocks.set(element, { text: name, rects: [box] });
  }

  const inside: string[] = [];
  const edge: string[] = [];
  const add = (list: string[], text: string) => {
    const said = tidy(text);
    if (said && !list.includes(said) && list.length < MOST) list.push(said);
  };

  if (mark.kind === 'area') {
    for (const { text, rects } of blocks.values()) {
      const total = rects.reduce((sum, r) => sum + area(r), 0);
      const covered = rects.reduce((sum, r) => sum + overlap(r, mark), 0);
      if (!covered) continue;
      add(covered / total >= 0.6 ? inside : edge, text);
    }
    return { inside, edge };
  }

  // A point: the smallest thing on the slide under it, and the texts within reach of it.
  const sx = frame.left + mark.x * scale;
  const sy = frame.top + mark.y * scale;
  let target: Box | undefined;
  for (const element of document.elementsFromPoint(sx, sy)) {
    if (element === stage || !stage.contains(element) || !isShown(element)) continue;
    const box = toStage(element.getBoundingClientRect());
    // The scene's own ground is everything: not what was pointed at.
    if (area(box) > STAGE_WIDTH * STAGE_HEIGHT * 0.8) continue;
    target = box;
    const block = blocks.get(element) ? element : blockFor(element);
    const said =
      blocks.get(block)?.text ?? pictureOf(element) ?? (element as HTMLElement).innerText;
    if (said) add(inside, said);
    break;
  }
  const near = { x: mark.x - 60, y: mark.y - 60, w: 120, h: 120 };
  for (const { text, rects } of blocks.values())
    if (rects.some((r) => overlap(r, near))) add(edge, text);
  return { inside, edge: edge.filter((t) => !inside.includes(t)), ...(target ? { target } : {}) };
}

/**
 * The part of the slide a mark's picture shows, in the stage's pixels and its shape, 16:9: the
 * mark with room round it to see what it is in. A small mark gets more room for its size than a
 * large one, as a small one is drawn less carefully: half its shorter side, from 80 to 240 pixels;
 * and never less than a third of the slide across, 640 × 360.
 */
export function cropOf(mark: Mark): Box {
  let box: Box;
  if (mark.kind === 'point') {
    const t = mark.target;
    // What the point is on, while it is small enough to show whole with room round it.
    box =
      t && t.w <= 1200 && t.h <= 675
        ? { x: t.x - 40, y: t.y - 40, w: t.w + 80, h: t.h + 80 }
        : { x: mark.x, y: mark.y, w: 0, h: 0 };
  } else {
    const room = Math.min(240, Math.max(80, Math.min(mark.w, mark.h) / 2));
    box = { x: mark.x - room, y: mark.y - room, w: mark.w + 2 * room, h: mark.h + 2 * room };
  }
  // At least 640 across, in the stage's shape, grown about its middle.
  let w = Math.max(box.w, (box.h * STAGE_WIDTH) / STAGE_HEIGHT, 640);
  w = Math.min(w, STAGE_WIDTH);
  const h = (w * STAGE_HEIGHT) / STAGE_WIDTH;
  const cx = mark.kind === 'point' && !mark.target ? mark.x : box.x + box.w / 2;
  const cy = mark.kind === 'point' && !mark.target ? mark.y : box.y + box.h / 2;
  const x = Math.min(Math.max(0, cx - w / 2), STAGE_WIDTH - w);
  const y = Math.min(Math.max(0, cy - h / 2), STAGE_HEIGHT - h);
  return { x, y, w, h };
}

const ORANGE = '#ea580c';

/**
 * Draw `marks` on the stage, and show the slide cropped to `crop` (stage pixels, 16:9), or whole.
 * Again with none, the slide as it was. For the render view, whose window is the stage's shape.
 */
export function showMarks(
  root: HTMLElement,
  stage: HTMLElement,
  marks: Mark[],
  crop: Box | null,
): void {
  stage.querySelector(':scope > .tobos-comment-marks')?.remove();
  root.style.transform = '';
  if (!marks.length && !crop) return;
  const scale = stage.getBoundingClientRect().width / STAGE_WIDTH || 1;
  const zoom = crop ? STAGE_WIDTH / crop.w : 1;
  // A line's width on the picture, in the stage's pixels.
  const px = (n: number) => n / (scale * zoom);
  const layer = document.createElement('div');
  layer.className = 'tobos-comment-marks';
  layer.style.cssText =
    'position:absolute;inset:0;pointer-events:none;z-index:2147483647;overflow:visible;';
  const el = (css: string) => {
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;box-sizing:border-box;${css}`;
    layer.append(d);
    return d;
  };
  for (const mark of marks) {
    let badge: { x: number; y: number };
    if (mark.kind === 'area') {
      // The rest of the slide veiled lightly, so the area stands out and what it cut off shows.
      el(
        `left:${mark.x}px;top:${mark.y}px;width:${mark.w}px;height:${mark.h}px;` +
          `border:${px(4)}px solid ${ORANGE};border-radius:${px(4)}px;` +
          `box-shadow:0 0 0 ${px(2)}px #fff, 0 0 0 ${STAGE_WIDTH * 2}px rgb(255 255 255 / ${crop && marks.length === 1 ? 0.35 : 0});`,
      );
      badge = { x: mark.x, y: mark.y };
    } else {
      if (mark.target)
        el(
          `left:${mark.target.x}px;top:${mark.target.y}px;width:${mark.target.w}px;height:${mark.target.h}px;` +
            `border:${px(1.5)}px dashed ${ORANGE};`,
        );
      const r = px(16);
      el(
        `left:${mark.x - r}px;top:${mark.y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;` +
          `border:${px(3)}px solid ${ORANGE};box-shadow:0 0 0 ${px(2)}px #fff, inset 0 0 0 ${px(2)}px #fff;`,
      );
      const d = px(5);
      el(
        `left:${mark.x - d}px;top:${mark.y - d}px;width:${2 * d}px;height:${2 * d}px;border-radius:50%;background:${ORANGE};`,
      );
      badge = { x: mark.x + r, y: mark.y - r };
    }
    if (mark.n !== undefined) {
      const size = px(32);
      // Whole on the slide, a whole slide's at its corner too.
      const wide = size + (String(mark.n).length - 1) * px(10);
      const left = Math.max(0, Math.min(STAGE_WIDTH - wide, badge.x - size / 2));
      const top = Math.max(0, Math.min(STAGE_HEIGHT - size, badge.y - size / 2));
      const b = el(
        `left:${left}px;top:${top}px;min-width:${size}px;height:${size}px;` +
          `padding:0 ${px(6)}px;border-radius:${size}px;background:${ORANGE};color:#fff;` +
          `border:${px(2)}px solid #fff;font:700 ${px(17)}px/1 system-ui,sans-serif;` +
          'display:flex;align-items:center;justify-content:center;',
      );
      b.textContent = String(mark.n);
    }
  }
  stage.append(layer);
  if (crop) {
    root.style.transformOrigin = '0 0';
    root.style.transform = `scale(${zoom}) translate(${-crop.x * scale}px, ${-crop.y * scale}px)`;
  }
}

/** A mark from the render link's `mark` (`area,x,y,w,h[,n]`, `point,x,y[,n[,tx,ty,tw,th]]`). */
export function markFromQuery(value: string | null): Mark | null {
  if (!value) return null;
  const [kind, ...rest] = value.split(',');
  const n = rest.map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  if (kind === 'area' && n.length >= 4)
    return { kind, x: n[0]!, y: n[1]!, w: n[2]!, h: n[3]!, ...(n.length > 4 ? { n: n[4] } : {}) };
  if (kind === 'point' && n.length >= 2)
    return {
      kind,
      x: n[0]!,
      y: n[1]!,
      w: 0,
      h: 0,
      ...(n.length > 2 ? { n: n[2] } : {}),
      ...(n.length >= 7 ? { target: { x: n[3]!, y: n[4]!, w: n[5]!, h: n[6]! } } : {}),
    };
  return null;
}

/** The render link's `mark` for a mark. */
export function markQuery(mark: Mark): string {
  const r = (v: number) => Math.round(v);
  if (mark.kind === 'area')
    return ['area', r(mark.x), r(mark.y), r(mark.w), r(mark.h), mark.n ?? 0].join(',');
  return [
    'point',
    r(mark.x),
    r(mark.y),
    mark.n ?? 0,
    ...(mark.target
      ? [r(mark.target.x), r(mark.target.y), r(mark.target.w), r(mark.target.h)]
      : []),
  ].join(',');
}
