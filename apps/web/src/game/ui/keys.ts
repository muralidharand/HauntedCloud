import type { Direction } from '../model/directions';

/** Movement keys of the maze (arrows and W A S D), and the direction each one means. */
export const KEY_DIRECTION: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right',
};

/** What `shouldHandleKey` reads of a keyboard event (a real `KeyboardEvent` fits). */
export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

const MAZE_KEYS = new Set([...Object.keys(KEY_DIRECTION), 'f', 'F', 'Enter']);
/** Elements where typing is for the element, never for the maze. */
const TEXT_FIELDS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
/** Open dialogs own the keyboard (focus is trapped in them). */
const DIALOGS = 'dialog[open], [role="dialog"], [role="alertdialog"]';
/** Controls that keep Enter and Space for their own click. */
const CLICKABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="link"], [role="menuitem"]';

const asElement = (target: EventTarget | null): Element | null => (target !== null && 'closest' in target ? (target as Element) : null);

/**
 * Whether the maze should act on this key. True for the movement keys, Enter and F, wherever focus is on the page, except
 * when the player is typing in a field, a dialog is open, a modifier key is held, another handler already took the key, or
 * Enter is pressed on a button, link or tab (it keeps its click).
 */
export function shouldHandleKey(event: KeyEventLike): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing === true) return false;
  if (!MAZE_KEYS.has(event.key)) return false;
  const el = asElement(event.target);
  if (el === null) return true;
  if (el.closest(TEXT_FIELDS) !== null) return false;
  if (el.closest(DIALOGS) !== null) return false;
  if (event.key === 'Enter' && el.closest(CLICKABLE) !== null) return false;
  return true;
}

/** Put keyboard focus on the maze (without scrolling), unless the player is typing in a field. */
export function focusMaze(host: HTMLElement | null): void {
  if (host === null) return;
  const active = document.activeElement;
  if (active !== null && active !== host && active.closest(TEXT_FIELDS) !== null) return;
  host.focus({ preventScroll: true });
}

/** Give focus back to the maze after a dialog closes. */
export function restoreMazeFocus(): void {
  window.requestAnimationFrame(() => focusMaze(document.querySelector<HTMLElement>('[data-testid="maze-canvas"]')));
}
