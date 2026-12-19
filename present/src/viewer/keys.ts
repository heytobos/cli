/**
 * The one key map: a key means the same wherever it lands, on the deck's page or in its preview,
 * and its action goes to whichever of the two owns it (ownerOf), in one message (actionIn).
 */
const ARRANGE = [
  'hide',
  'undo',
  'redo',
  'up',
  'down',
  'first',
  'last',
  'remove',
  'rename',
  'menu',
  'retitle',
  'select-down',
  'select-up',
] as const;
const ACTIONS = [
  'next',
  'prev',
  'next-scene',
  'prev-scene',
  'fullscreen',
  'end',
  'present',
  'guides',
  'comment',
  'comment-lock',
  ...ARRANGE,
] as const;
export type Action = (typeof ACTIONS)[number];
export const ARRANGING: ReadonlySet<Action> = new Set(ARRANGE);

export interface Move {
  by: 'beat' | 'scene';
  delta: 1 | -1;
}

const MOVES: Partial<Record<Action, Move>> = {
  next: { by: 'beat', delta: 1 },
  prev: { by: 'beat', delta: -1 },
  'next-scene': { by: 'scene', delta: 1 },
  'prev-scene': { by: 'scene', delta: -1 },
};

export function moveOf(what: Action): Move | null {
  return MOVES[what] ?? null;
}

/** What Enter presses where it has the focus, rather than rename a scene. */
export const PRESSED = 'button, a[href], summary, [role=button], [role=tab]';

/**
 * Who carries an action out: the deck's page presents, arranges and comments; the slides do the
 * rest.
 */
export function ownerOf(what: Action): 'page' | 'slides' {
  return what === 'present' || what === 'comment' || what === 'comment-lock' || ARRANGING.has(what)
    ? 'page'
    : 'slides';
}

export const actionMessage = (what: Action) => ({ type: 'tobos:action', action: what });

export function actionIn(data: unknown): Action | null {
  const { type, action } = (data ?? {}) as { type?: unknown; action?: unknown };
  return type === 'tobos:action' && ACTIONS.includes(action as Action) ? (action as Action) : null;
}

/** A field someone types in, whose keys are its own. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** A menu or dialog open over the page, whose keys are its own. */
const OVER = '[role=menu], dialog[open], [role=dialog]:not(dialog)';

/**
 * ⌘Z or ⇧⌘Z (Ctrl on Windows and Linux): not in a field, whose own text it is there, nor in a menu
 * or dialog over the page.
 */
export function undoKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z')
    return null;
  if ((event.target as Element | null)?.closest?.(`${EDITABLE}, ${OVER}`)) return null;
  return event.shiftKey ? 'redo' : 'undo';
}

/**
 * What a key press means on stage. While the deck's page is `arranging` its scenes, ⇧↓ ⇧↑ select
 * them; elsewhere they step a scene, as ↓ ↑ do.
 */
export function action(event: KeyboardEvent, arranging = false): Action | null {
  const target = event.target as Element | null;
  if (target?.closest?.(EDITABLE)) return null;
  const command = event.metaKey || event.ctrlKey;
  if (command && event.key === 'Enter') return 'present';
  const undo = undoKey(event);
  if (undo) return undo;
  if (command && !event.altKey) {
    if (event.key === 'ArrowUp') return event.shiftKey ? 'first' : 'up';
    if (event.key === 'ArrowDown') return event.shiftKey ? 'last' : 'down';
    if (event.key === 'Backspace') return 'remove';
  }
  if (event.shiftKey && event.key === 'F10') return 'menu';
  if (command || event.altKey) return null;
  if (arranging && event.shiftKey && event.key === 'ArrowDown') return 'select-down';
  if (arranging && event.shiftKey && event.key === 'ArrowUp') return 'select-up';
  switch (event.key) {
    // A clicker's PageDown and PageUp step beats, so a presenter's goes through every one.
    case 'ArrowRight':
    case 'PageDown':
      return 'next';
    // Space presses a focused button, as everywhere; elsewhere it steps.
    case ' ':
      return target?.closest?.(PRESSED) ? null : 'next';
    case 'ArrowLeft':
    case 'PageUp':
      return 'prev';
    case 'ArrowDown':
      return 'next-scene';
    case 'ArrowUp':
      return 'prev-scene';
    case 'f':
    case 'F':
      return 'fullscreen';
    case 'Escape':
      return 'end';
    case 'l':
    case 'L':
      return 'guides';
    case 'h':
    case 'H':
      return 'hide';
    case 'Delete':
      return 'remove';
    case 'Enter':
    case 'F2':
      return 'rename';
    case 'ContextMenu':
      return 'menu';
    case 'r':
    case 'R':
      return 'retitle';
    // Comment mode on the deck's page, as C is in Figma: each click a pin, each drag an area.
    case 'c':
    case 'C':
      // ⇧C keeps it on, comment after comment, until Esc.
      return event.shiftKey ? 'comment-lock' : 'comment';
    default:
      return null;
  }
}

/**
 * The presenter's view's own keys, beside the stage's. The view takes the notes' keys only when it
 * has notes, and ⌫ only after a jump; otherwise they are the stage's.
 */
export type PresenterKey =
  'pause' | 'larger' | 'smaller' | 'notes-down' | 'notes-up' | 'back' | 'animations' | 'keys';

export function presenterKey(event: KeyboardEvent): PresenterKey | null {
  const target = event.target as Element | null;
  if (target?.closest?.(EDITABLE)) return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.shiftKey && event.key === 'ArrowDown') return 'notes-down';
  if (event.shiftKey && event.key === 'ArrowUp') return 'notes-up';
  switch (event.key) {
    case 'p':
    case 'P':
      return 'pause';
    case '+':
    case '=':
      return 'larger';
    case '-':
      return 'smaller';
    case 'Backspace':
      return 'back';
    case 'a':
    case 'A':
      return 'animations';
    case '?':
      return 'keys';
    default:
      return null;
  }
}
