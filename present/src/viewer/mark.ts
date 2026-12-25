/** A comment's mark in the render link, `?mark=`: the app writes it, the render view reads it. */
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
