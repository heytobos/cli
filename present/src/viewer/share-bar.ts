import { setTooltip } from '@tobos/site/tooltip';
import { contents as contentsOf, type ContentsDeck } from './contents.ts';
import { icon } from './icon.ts';

/**
 * A share link's own controls, over the stage's corners: the PDF to download and the animations on
 * or off on the right, the contents (contents.ts) and fullscreen on the left (F does that too).
 * They show while the pointer moves or the stage is tapped, and fade a moment after, but stay
 * while the contents are open; they are buttons, so a click on them never steps the deck
 * (taps.ts). `moved` is for each move of the deck, and each push.
 */
export function shareBar(
  root: HTMLElement,
  shared: { pdf?: string },
  setAnimate: (on: boolean) => void,
  toggleFullscreen: () => void,
  deck: ContentsDeck,
): { moved: () => void; dispose: () => void } {
  // Chrome on the dark ground (chrome-style.ts): tobos.ai's buttons, turned over.
  const bar = document.createElement('div');
  bar.className = 'tobos-share-bar tobos-chrome on-ink';
  if (shared.pdf) {
    const pdf = button('Download PDF', (b) => void download(b, shared.pdf!));
    pdf.prepend(icon(DOWNLOAD));
    bar.append(pdf);
  }
  bar.append(animationToggle(setAnimate));
  const left = document.createElement('div');
  left.className = 'tobos-share-bar tobos-share-left tobos-chrome on-ink';
  // Left first: the keys go through the bar as it reads, the contents to the animations.
  const bars = [left, bar];
  const contents = contentsOf(deck, (open) => left.classList.toggle('tobos-open', open));
  left.append(contents.button);
  // A phone's Safari has no fullscreen for a page: no button there.
  let fullscreen: ReturnType<typeof fullscreenButton> | null = null;
  if (document.fullscreenEnabled) {
    fullscreen = fullscreenButton(toggleFullscreen);
    left.append(fullscreen.element);
  }
  // Its own, between its buttons too: a tap there never steps the deck (taps.ts).
  for (const b of bars) b.dataset.interactive = '';
  root.append(...bars);

  let timer = 0;
  const show = () => {
    for (const b of bars) b.classList.add('tobos-shown');
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const b of bars) b.classList.remove('tobos-shown');
    }, 2500);
  };
  show();
  root.addEventListener('pointermove', show);
  root.addEventListener('pointerdown', show);
  // A tap on a faded bar, which lets the pointer through to the stage, only wakes it: not the
  // stage's tap under it, which would step the deck (taps.ts), nor a press of the button it lands on
  // once shown, whose click the touch's end cancels. A mouse shows the bar on its way there.
  let waking: number | null = null;
  let hush = false;
  const wake = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const faded = bars.find((b) => {
      const r = b.getBoundingClientRect();
      const over =
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      return over && getComputedStyle(b).pointerEvents === 'none';
    });
    if (!faded) return;
    waking = e.pointerId;
    hush = e.pointerType === 'touch';
    e.stopPropagation();
    show();
  };
  const woken = (e: PointerEvent) => {
    if (e.pointerId !== waking) return;
    waking = null;
    e.stopPropagation();
    // A pen's click comes with its release, in this task; a touch's after its end (hushed).
    if (e.pointerType === 'touch') return;
    const swallow = (click: Event) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, true));
  };
  const unwake = (e: PointerEvent) => {
    if (e.pointerId === waking) waking = null;
  };
  const hushed = (e: TouchEvent) => {
    if (!hush || e.touches.length) return;
    hush = false;
    if (e.type === 'touchend') e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('pointerdown', wake, true);
  window.addEventListener('pointerup', woken, true);
  window.addEventListener('pointercancel', unwake, true);
  window.addEventListener('touchend', hushed, { capture: true, passive: false });
  window.addEventListener('touchcancel', hushed, true);
  // The keys in either half show the whole bar, as a video player's controls do, while the focus is
  // in it; a click's focus leaves it to fade as before.
  const focusIn = (e: FocusEvent) => {
    if ((e.target as Element).matches(':focus-visible'))
      for (const b of bars) b.classList.add('tobos-keyed');
  };
  const focusOut = (e: FocusEvent) => {
    if (!bars.some((b) => b.contains(e.relatedTarget as Node)))
      for (const b of bars) b.classList.remove('tobos-keyed');
  };
  // Out of the bar by the keys: Esc, or a key that moves the deck (which still moves it), gives the
  // focus back to the page, and the bar fades as it does after the pointer.
  const leave = (e: KeyboardEvent) => {
    // Space or Enter on a button presses it, as from the keys anywhere, not the deck's next beat.
    if ((e.key === ' ' || e.key === 'Enter') && (e.target as Element).closest('button')) {
      e.stopPropagation();
      return;
    }
    if (
      !['Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(
        e.key,
      )
    )
      return;
    (document.activeElement as HTMLElement | null)?.blur();
  };
  for (const b of bars) {
    b.addEventListener('focusin', focusIn);
    b.addEventListener('focusout', focusOut);
    b.addEventListener('keydown', leave);
  }
  return {
    moved: contents.moved,
    dispose: () => {
      window.clearTimeout(timer);
      root.removeEventListener('pointermove', show);
      root.removeEventListener('pointerdown', show);
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('pointerup', woken, true);
      window.removeEventListener('pointercancel', unwake, true);
      window.removeEventListener('touchend', hushed, true);
      window.removeEventListener('touchcancel', hushed, true);
      fullscreen?.dispose();
      contents.dispose();
      for (const b of bars) b.remove();
    },
  };
}

function button(label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'btn';
  element.append(text(label));
  element.addEventListener('click', (event) => {
    // Clicked, the arrow keys and space step the deck again, rather than press this. Pressed from
    // the keys (no click count), the focus stays, for the next Tab: Esc or an arrow leaves the bar.
    if (event.detail !== 0) element.blur();
    onClick(element);
  });
  return element;
}

function text(label: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = label;
  return span;
}

/**
 * Animations on or off, as the deck's page has it: as the visitor's system asks (no animation for
 * less motion) until they choose, and then as they chose, which this browser remembers.
 */
function animationToggle(setAnimate: (on: boolean) => void): HTMLButtonElement {
  let on = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    const stored = localStorage.getItem('tobos:animate');
    if (stored !== null) on = stored !== 'false';
  } catch {
    // Storage blocked: as the system asks.
  }
  const element = button('Animations', () => {
    on = !on;
    try {
      localStorage.setItem('tobos:animate', String(on));
    } catch {
      // Private browsing may refuse: the choice lasts until the page closes.
    }
    update();
  });
  element.classList.add('tobos-animations');
  // The label stays; the icon says on or off, struck through when off.
  const update = () => {
    element.querySelector('svg')?.remove();
    element.prepend(icon(on ? SPARKLES : SPARKLES_OFF));
    element.setAttribute('aria-pressed', String(on));
    setTooltip(element, { kind: 'name', text: `Turn the animations ${on ? 'off' : 'on'}` });
    setAnimate(on);
  };
  update();
  return element;
}

/**
 * Fullscreen, as an icon alone: the corners out, or in while the page is fullscreen, however it got
 * there (this, F, or Esc to leave).
 */
function fullscreenButton(toggleFullscreen: () => void) {
  const element = button('', () => toggleFullscreen());
  element.classList.add('btn-icon', 'tobos-fullscreen');
  const update = () => {
    const on = Boolean(document.fullscreenElement);
    element.replaceChildren(icon(on ? MINIMIZE : MAXIMIZE));
    const label = on ? 'Exit fullscreen' : 'Fullscreen';
    element.setAttribute('aria-label', label);
    setTooltip(element, { kind: 'name', text: label, shortcut: 'F' });
  };
  update();
  document.addEventListener('fullscreenchange', update);
  return { element, dispose: () => document.removeEventListener('fullscreenchange', update) };
}

// Lucide's icons (ISC), drawn as the app draws them; the off one is struck through.
const DOWNLOAD =
  '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>';
const SPARKLES =
  '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>';
const SPARKLES_OFF = `${SPARKLES}<path d="m2 2 20 20"/>`;
const MAXIMIZE =
  '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>';
const MINIMIZE =
  '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>';

/**
 * The PDF is made on its first download, which can take a while for a long deck: the button says
 * so meanwhile, and the file saves once it has arrived.
 */
async function download(button: HTMLButtonElement, url: string) {
  if (button.disabled) return;
  // The label is the button's text; its icon stays.
  const words = button.querySelector('span')!;
  const label = words.textContent;
  // The bar stays in sight while it has something to say: preparing, or what went wrong.
  const bar = button.closest('.tobos-share-bar');
  bar?.classList.add('tobos-busy');
  const done = () => {
    words.textContent = label;
    button.classList.remove('tobos-failed');
    bar?.classList.remove('tobos-busy');
  };
  button.disabled = true;
  words.textContent = 'Preparing the PDF…';
  try {
    const response = await fetch(url);
    // The server's own words when it wrote a short one for people; a page or a long body isn't.
    if (!response.ok) {
      const said = response.headers.get('content-type')?.startsWith('text/plain')
        ? (await response.text()).trim()
        : '';
      throw new Error(said.length > 0 && said.length <= 160 ? said : '');
    }
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName(response.headers.get('content-disposition')) ?? 'deck.pdf';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    done();
  } catch (error) {
    words.textContent = (error as Error).message || 'The PDF could not be made.';
    // What went wrong takes the red mark at the button's edge; the words stay ink.
    button.classList.add('tobos-failed');
    window.setTimeout(done, 6000);
  } finally {
    button.disabled = false;
  }
}

/** The name a Content-Disposition header gives the file: its UTF-8 one if it has one. */
export function fileName(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8);
    } catch {
      // fall through to the plain one
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1];
}
