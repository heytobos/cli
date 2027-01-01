/**
 * Patterns over the names in media.json, which the check, a share and the viewer's
 * `import.meta.glob` each match the same way. The deck writes both pattern and names, so no
 * regex: each part is found leftmost in turn, which never backtracks.
 */

/** A format 1 matcher, a media() template literal's (`cow/*.png`): `*` matches anything, `/` too. */
export function mediaMatcher(pattern: string): (name: string) => boolean {
  const parts = pattern.split(/\*+/);
  if (parts.length === 1) return (name) => name === pattern;
  const first = parts[0]!;
  const last = parts.at(-1)!;
  const middle = parts.slice(1, -1);
  return (name) => {
    const end = name.length - last.length;
    // Cut out and compared whole: startsWith and endsWith go letter by letter, 20 times as slow.
    if (end < first.length || name.slice(end) !== last || name.slice(0, first.length) !== first)
      return false;
    let at = first.length;
    for (const part of middle) {
      at = name.indexOf(part, at);
      if (at < 0 || at + part.length > end) return false;
      at += part.length;
    }
    return true;
  };
}

/** An `import.meta.glob` matcher, as Vite's: `*` stays in a folder's name, a `**` folder is any number. */
export function globMatcher(pattern: string): (name: string) => boolean {
  const runs: ((segment: string) => boolean)[][] = [[]];
  for (const segment of pattern.split('/'))
    if (segment === '**') runs.push([]);
    else runs.at(-1)!.push(mediaMatcher(segment));
  const fits = (run: ((segment: string) => boolean)[], segments: string[], at: number) =>
    run.every((matches, i) => matches(segments[at + i]!));
  const first = runs[0]!;
  if (runs.length === 1)
    return (name) => {
      const segments = name.split('/');
      return segments.length === first.length && fits(first, segments, 0);
    };
  const last = runs.at(-1)!;
  const middle = runs.slice(1, -1);
  return (name) => {
    const segments = name.split('/');
    const end = segments.length - last.length;
    if (end < first.length || !fits(first, segments, 0) || !fits(last, segments, end)) return false;
    let at = first.length;
    for (const run of middle) {
      while (at + run.length <= end && !fits(run, segments, at)) at++;
      if (at + run.length > end) return false;
      at += run.length;
    }
    return true;
  };
}

/** What matching patterns may take, in about a nanosecond each: 2,000 names by 200 patterns fit. */
export const matchBudget = () => ({ left: 500_000_000 });

/**
 * The names a pattern matches, found once for each; undefined for one that is more than is left of
 * the budget, and for each after it: whoever asks says what is safe then.
 */
export function matcherOf(
  names: string[],
  glob = true,
  budget = matchBudget(),
): (pattern: string) => string[] | undefined {
  const found = new Map<string, string[]>();
  const halvings = Math.ceil(Math.log2(names.length + 1));
  let sorted: string[] | undefined;
  /** The first of `sorted` for which `before` no longer holds. */
  const firstNot = (before: (name: string) => boolean) => {
    let low = 0;
    let high = sorted!.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (before(sorted![mid]!)) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return (pattern) => {
    if (!names.length || (glob ? pattern === '**' : /^\*+$/.test(pattern))) return names;
    if (found.has(pattern) || budget.left < 0) return found.get(pattern);
    if (!sorted) {
      budget.left -= halvings * names.reduce((sum, name) => sum + 50 + name.length, 0);
      sorted = names.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }
    budget.left -= 500 + 5 * pattern.length;
    if (budget.left < 0) return undefined;
    // Most names are ruled out by what the pattern starts with (`a/**` matches `a` too).
    const [head = ''] = pattern.split('*', 1);
    const start = head.endsWith('/') ? head.slice(0, -1) : head;
    budget.left -= halvings * (200 + 8 * start.length);
    if (budget.left < 0) return undefined;
    const near = sorted.slice(
      firstNot((name) => name < start),
      firstNot((name) => name < start || name.startsWith(start)),
    );
    if (near.length) {
      const text = near.join('/');
      // Each part between two `*` is looked for all through a name.
      const parts = pattern.match(glob ? /\*(?=[^/*]+\*)/g : /\*(?=[^*]+\*)/g)?.length ?? 0;
      budget.left -=
        near.length * (200 + pattern.length - pattern.lastIndexOf('*')) +
        100 * pattern.length +
        text.length * (1 + parts * 10 + (parts && pattern.length / 20));
      if (budget.left > 0) {
        const folders = text.split('/').length;
        const steps = pattern.split('/');
        budget.left -= 6 * folders * steps.length;
        // What stands between two `**` is tried at each folder, letter by letter.
        if (glob && steps.indexOf('**') !== steps.lastIndexOf('**'))
          budget.left -= 2 * Math.min(text.length * steps.length, folders * pattern.length);
      }
    }
    if (budget.left < 0) return undefined;
    const matched = near.length ? near.filter((glob ? globMatcher : mediaMatcher)(pattern)) : near;
    found.set(pattern, matched);
    return matched;
  };
}
