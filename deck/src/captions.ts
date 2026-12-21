/**
 * A caption on a scene of several beats: a line for each, in order, as Enter starts the next one on
 * the deck's page. A beat without a line of its own, or with an empty one, keeps the words before it;
 * lines past the last beat show with the last. A scene of one beat shows its caption whole, its
 * paragraphs and all. The share link and the deck's page both read it this way.
 */

/** The caption's lines, one a beat, the empty ones at its end gone. */
export function captionLines(text: string): string[] {
  const lines = text.split('\n').map((line) => line.trim());
  while (lines.length > 1 && !lines.at(-1)) lines.pop();
  return lines;
}

/**
 * The lines beat `beat` (from 0) of `beats` shows: its own, else the last before it with words, and
 * on the last beat every line from there on. Empty if no line before it has words.
 */
export function linesOfBeat(lines: readonly string[], beat: number, beats: number): number[] {
  let at = Math.min(beat, lines.length - 1);
  while (at >= 0 && !lines[at]) at--;
  if (at < 0) return [];
  if (beat < beats - 1) return [at];
  return lines.flatMap((line, i) => (i === at || (i > at && line) ? [i] : []));
}

/** What beat `beat` of a scene of `beats` shows of `text`: on a scene of one beat, all of it. */
export function captionOfBeat(text: string, beat: number, beats: number): string {
  if (beats < 2) return text;
  const lines = captionLines(text);
  return linesOfBeat(lines, beat, beats)
    .map((i) => lines[i])
    .join('\n\n');
}
