/** Below this, a clip downloads slower than it plays: most clips a deck holds play at 2–6 Mbps. */
const CLIP_BITS_PER_SECOND = 8_000_000;
/** Files this small come in the time a request takes, whatever the connection: they say nothing. */
const TELLING_BYTES = 64_000;
/** How many of the latest such files to go by. */
const LATEST = 12;

/**
 * The latest larger files this page fetched, as they come: the browser's own list of them stops
 * at its first 250 files, which a deck flicked through for a while has fetched long before.
 */
const latest: PerformanceResourceTiming[] = [];
let watching = false;
/** Start keeping them, from the page's first files on, before slow() is first asked. */
export function watchConnection() {
  if (watching || typeof PerformanceObserver === 'undefined') return;
  watching = true;
  new PerformanceObserver((list) => {
    for (const file of list.getEntries() as PerformanceResourceTiming[])
      if (file.transferSize >= TELLING_BYTES && file.responseEnd > file.responseStart)
        latest.push(file);
    // The latest to finish: a list comes in the order its files started.
    latest.sort((a, b) => a.responseEnd - b.responseEnd);
    latest.splice(0, Math.max(0, latest.length - LATEST));
  }).observe({ type: 'resource', buffered: true });
}

/**
 * Whether this page's downloads come slower than a clip plays, by its latest larger files: their
 * bytes over the time any of them was coming, so files fetched side by side count as the one
 * connection they share. Nothing to go by yet: slow, as a clip that waits is worse than bytes.
 */
export function slow(): boolean {
  watchConnection();
  if (!latest.length) return true;
  let bits = 0;
  let seconds = 0;
  let until = 0;
  for (const file of [...latest].sort((a, b) => a.responseStart - b.responseStart)) {
    bits += file.transferSize * 8;
    const from = Math.max(file.responseStart, until);
    if (file.responseEnd > from) seconds += (file.responseEnd - from) / 1000;
    until = Math.max(until, file.responseEnd);
  }
  return seconds > 0 && bits / seconds < CLIP_BITS_PER_SECOND;
}
