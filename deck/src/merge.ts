/**
 * A three-way merge of a text file, line by line: what only one side changed is that side's, a
 * change both made alike is made once, and lines both changed or added at one place differently
 * are a conflict. The one merge: the server's `write`, and the CLI's `pull`.
 */

interface Hunk {
  from: number;
  to: number;
  lines: string[];
}

/** The most cells the table of a side's changes may have: past it, a merge is a conflict. */
const MOST = 4_000_000;

/**
 * What merges made together may still take, in cells, both sides of each, and a character of the
 * texts as CHARACTER of them; none left, a conflict.
 */
export interface MergeBudget {
  cells: number;
}

const CHARACTER = 4;

/** `ours` and `theirs`, both made from `base`, as one text; undefined for a conflict. */
export function mergeText(
  base: string,
  ours: string,
  theirs: string,
  budget: MergeBudget = { cells: Infinity },
): string | undefined {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  const characters = (base.length + ours.length + theirs.length) * CHARACTER;
  if (characters > budget.cells) return undefined;
  budget.cells -= characters;
  const [b, o, t] = [base, ours, theirs].map(split) as [string[], string[], string[]];
  // Each line by a number: two long lines that start alike are compared once, not in every cell.
  const numbers = new Map<string, number>();
  const numbered = (lines: string[]) =>
    lines.map((line) => {
      const number = numbers.get(line) ?? numbers.size;
      numbers.set(line, number);
      return number;
    });
  const [bn, on, tn] = [b, o, t].map(numbered) as [number[], number[], number[]];
  let changes: [Hunk[], Hunk[]];
  try {
    changes = [hunksOf(bn, on, o, budget), hunksOf(bn, tn, t, budget)];
  } catch (error) {
    if (error instanceof TooLarge) return undefined;
    throw error;
  }
  const hunks = [
    ...changes[0].map((h) => ({ ...h, side: 0 })),
    ...changes[1].map((h) => ({ ...h, side: 1 })),
  ].sort((x, y) => x.from - y.from || x.to - y.to);
  const merged: string[] = [];
  let at = 0;
  for (let i = 0; i < hunks.length;) {
    // The hunks that overlap or meet at one place, from either side, go together.
    const group = [hunks[i]!];
    let to = hunks[i]!.to;
    for (i++; i < hunks.length && overlaps(hunks[i]!, group.at(-1)!.from, to); i++) {
      group.push(hunks[i]!);
      to = Math.max(to, hunks[i]!.to);
    }
    const from = group[0]!.from;
    const sides = new Set(group.map((h) => h.side));
    let lines: string;
    if (sides.size === 1) lines = applied(b, group, from, to);
    else {
      const mine = applied(
        b,
        group.filter((h) => h.side === 0),
        from,
        to,
      );
      const yours = applied(
        b,
        group.filter((h) => h.side === 1),
        from,
        to,
      );
      if (mine !== yours) return undefined;
      lines = mine;
    }
    merged.push(b.slice(at, from).join(''), lines);
    at = to;
  }
  merged.push(b.slice(at).join(''));
  return merged.join('');
}

/** Whether a hunk touches the stretch `[from, to)`: overlapping it, or added at the same place. */
function overlaps(hunk: Hunk, from: number, to: number): boolean {
  return (
    hunk.from < to || hunk.from === from || (hunk.from === to && (hunk.to === to || from === to))
  );
}

function applied(base: string[], hunks: Hunk[], from: number, to: number): string {
  const out: string[] = [];
  let at = from;
  for (const hunk of hunks) {
    out.push(base.slice(at, hunk.from).join(''), hunk.lines.join(''));
    at = hunk.to;
  }
  return out.join('') + base.slice(at, to).join('');
}

/** A text's lines, each with its end, the last without one if the text has none. */
function split(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * What changed from `all` to `other`, whose text is `lines`: the lines both keep at the start and
 * the end set aside.
 */
function hunksOf(all: number[], other: number[], lines: string[], budget: MergeBudget): Hunk[] {
  let start = 0;
  while (start < all.length && start < other.length && all[start] === other[start]) start++;
  let end = 0;
  while (
    end < all.length - start &&
    end < other.length - start &&
    all[all.length - 1 - end] === other[other.length - 1 - end]
  )
    end++;
  const a = all.slice(start, all.length - end);
  const b = other.slice(start, other.length - end);
  const cells = (a.length + 1) * (b.length + 1);
  if (cells > Math.min(MOST, budget.cells)) throw new TooLarge();
  budget.cells -= cells;
  return middleHunks(a, b, lines.slice(start)).map((h) => ({
    ...h,
    from: h.from + start,
    to: h.to + start,
  }));
}

class TooLarge extends Error {}

/** What changed from `a` to `b`, whose text is `lines`, by their longest common subsequence. */
function middleHunks(a: number[], b: number[], lines: string[]): Hunk[] {
  const width = b.length + 1;
  const tail = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      tail[i * width + j] =
        a[i] === b[j]
          ? tail[(i + 1) * width + j + 1]! + 1
          : Math.max(tail[(i + 1) * width + j]!, tail[i * width + j + 1]!);
  const hunks: Hunk[] = [];
  let [i, j] = [0, 0];
  let open: Hunk | undefined;
  const close = () => {
    if (open) hunks.push(open);
    open = undefined;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close();
      i++;
      j++;
    } else if (
      j < b.length &&
      (i === a.length || tail[i * width + j + 1]! >= tail[(i + 1) * width + j]!)
    ) {
      open ??= { from: i, to: i, lines: [] };
      open.lines.push(lines[j++]!);
    } else {
      open ??= { from: i, to: i, lines: [] };
      open.to = ++i;
    }
  }
  close();
  return hunks;
}
