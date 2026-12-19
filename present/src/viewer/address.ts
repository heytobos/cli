const WINDOW_MS = 10_000;
const MOST = 90;
const writtenAt: number[] = [];
let waiting: string | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
const replace = (url: string) => history.replaceState(null, '', url);

/**
 * The position in the address bar. Safari throws past 100 changes to it in 10 seconds, which an
 * arrow key held down reaches in three: past 90, a move waits for room, and of those waiting only
 * the last is written. `write` replaces the address: a page with a router of its own, the app's,
 * passes the router's way, which may be asynchronous.
 */
export function showHash(hash: string, write: (url: string) => unknown = replace) {
  waiting = hash;
  const now = Date.now();
  while (writtenAt.length > 0 && now - writtenAt[0]! >= WINDOW_MS) writtenAt.shift();
  if (writtenAt.length >= MOST) {
    retry ??= setTimeout(
      () => {
        retry = undefined;
        if (waiting !== undefined) showHash(waiting, write);
      },
      writtenAt[0]! + WINDOW_MS - now,
    );
    return;
  }
  waiting = undefined;
  if (location.hash === hash) return;
  writtenAt.push(now);
  // Refused, by a limit of the browser's own, now or by a write that ends later: the next move
  // writes it.
  try {
    void Promise.resolve(write(`${location.pathname}${location.search}${hash}`)).catch(() => {});
  } catch {
    // As said.
  }
}

/** Drops a position waiting for room to be written: the address names another by now. */
export function forgetHash() {
  waiting = undefined;
  clearTimeout(retry);
  retry = undefined;
}
