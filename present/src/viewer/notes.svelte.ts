/**
 * The presenter's notes: read in paragraphs, and written in the presenter's window by someone who
 * may edit the deck, saved as they type, as on the deck's page.
 */
import { SvelteMap } from 'svelte/reactivity';

/** A paragraph at each blank line, with where it starts in the text, for a click to find its place. */
export function paragraphs(text: string): { text: string; at: number }[] {
  const found: { text: string; at: number }[] = [];
  const blank = /\n\s*\n/g;
  let start = 0;
  for (;;) {
    const gap = blank.exec(text);
    const part = text.slice(start, gap ? gap.index : undefined);
    const trimmed = part.trim();
    if (trimmed) found.push({ text: trimmed, at: start + part.indexOf(trimmed) });
    if (!gap) return found;
    start = gap.index + gap[0].length;
  }
}

/** What a page's `keepalive` requests, which outlast it, may send together: 64 KB, less some room. */
const KEEPALIVE = 60_000;
const AGAIN_MS = 3000;

/**
 * Saves a scene's notes as they are typed: a moment after the last key, when the box closes, and as
 * the page goes away. One that doesn't reach the server is sent again until it does; one the
 * server refuses says why, and isn't. Until the server has a text, it shows over the server's.
 */
export class NotesWriter {
  /** Texts typed and not saved yet, by scene. */
  readonly #typed = new SvelteMap<string, string>();
  #problem = $state('');
  #timer: ReturnType<typeof setTimeout> | undefined;
  #due: string | undefined;
  #sending: Promise<void> = Promise.resolve();
  readonly #url: string;
  /** Told of each text the server has. */
  readonly #saved: (scene: string, text: string) => void;

  constructor(url: string, saved: (scene: string, text: string) => void) {
    this.#url = url;
    this.#saved = saved;
  }

  /** What went wrong with the last save, or ''. */
  get problem() {
    return this.#problem;
  }

  /** The scene's text, typed and not saved yet. */
  typed(scene: string): string | undefined {
    return this.#typed.get(scene);
  }

  type(scene: string, text: string) {
    // Last in the map, as typed last: the page going sends it first.
    this.#typed.delete(scene);
    this.#typed.set(scene, text);
    clearTimeout(this.#timer);
    if (this.#due !== undefined && this.#due !== scene) this.#save(this.#due);
    this.#due = scene;
    this.#timer = setTimeout(() => this.flush(), 800);
  }

  /** Saves what waits for its moment now. */
  flush() {
    clearTimeout(this.#timer);
    const due = this.#due;
    this.#due = undefined;
    if (due !== undefined) this.#save(due);
  }

  /**
   * The page is going: every text the server hasn't said it has, waiting for its moment, on its
   * way or to be sent again, is sent at once, outlasting it, as a save on its way ends with the page.
   */
  leave() {
    clearTimeout(this.#timer);
    this.#due = undefined;
    // The last typed first, while the 64 KB the page's keepalive requests share hold them; the
    // rest, saves that failed before, are sent all the same, and may end with the page.
    let room = KEEPALIVE;
    for (const [scene, text] of [...this.#typed].reverse()) {
      const size = new TextEncoder().encode(JSON.stringify({ scene, text })).length;
      const outlasts = size <= room;
      if (outlasts) room -= size;
      void this.#post(scene, text, outlasts);
    }
  }

  /** One save after another, so the last typed lands last. */
  #save(scene: string) {
    this.#sending = this.#sending.then(() => this.#send(scene));
  }

  async #send(scene: string): Promise<void> {
    for (;;) {
      const text = this.#typed.get(scene);
      // Saved already, by a save queued before this one.
      if (text === undefined) return;
      const response = await this.#post(scene, text);
      if (response?.ok) {
        if (this.#typed.get(scene) === text) this.#typed.delete(scene);
        this.#problem = '';
        this.#saved(scene, text);
        return;
      }
      // No longer the person's to write, as the deck is frozen: sending it again changes nothing.
      if (response?.status === 403) {
        this.#problem = 'These notes aren’t saved: the deck can’t be edited now.';
        return;
      }
      if (response && response.status >= 400 && response.status < 500) {
        const said = await response.text().catch(() => '');
        this.#problem = `These notes aren’t saved: ${said || 'reload the page to go on.'}`;
        return;
      }
      this.#problem =
        'These notes aren’t saved yet: they are sent again until the connection is back.';
      await new Promise((done) => setTimeout(done, AGAIN_MS));
    }
  }

  /** Only the page's last saves outlast it: the 64 KB a page's keepalive requests share are theirs. */
  #post(scene: string, text: string, keepalive = false): Promise<Response | undefined> {
    return fetch(this.#url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scene, text }),
      keepalive,
    }).catch(() => undefined);
  }
}
