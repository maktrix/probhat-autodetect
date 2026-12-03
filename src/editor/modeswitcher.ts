/**
 * The global mode switcher.
 *
 * A small `[Auto] | [Always Bangla] | [Always English]` control that shows
 * the editor's operating mode and changes it.
 *
 * The switcher is a DOM module, but it decides nothing: the modes and their
 * order come from `modes.ts`, and the change is handed to a callback. The
 * only thing this module adds is the *selected* state, which is derived from
 * the mode rather than stored separately — so the switcher and the editor
 * can never disagree about the current mode.
 */

/**
 * The modes, in the order the switcher shows them.
 */
import { EDITOR_MODES, MODE_LABELS, type EditorMode } from './modes';

/**
 * The switcher's element.
 */
export interface ModeSwitcher {
  /** The element holding the buttons. */
  readonly element: HTMLElement;
  /** Show which mode is active. */
  setMode: (mode: EditorMode) => void;
  /** The mode the switcher is showing. */
  getMode: () => EditorMode;
  /** Remove the switcher from the DOM. */
  destroy: () => void;
}

/**
 * Create the mode switcher.
 *
 * @param parent The element to append the switcher to.
 * @param initial The mode to start on.
 * @param onChange Called when the user picks a mode.
 */
export function createModeSwitcher(
  parent: HTMLElement,
  initial: EditorMode,
  onChange: (mode: EditorMode) => void,
): ModeSwitcher {
  const element = document.createElement('div');
  element.className = 'mode-switcher';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Conversion mode');

  let mode: EditorMode = initial;

  const buttons = new Map<EditorMode, HTMLButtonElement>();

  for (const candidate of EDITOR_MODES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mode-switcher__button';
    button.dataset.mode = candidate;
    button.textContent = MODE_LABELS[candidate];
    button.addEventListener('click', () => {
      setMode(candidate);
      onChange(candidate);
    });
    buttons.set(candidate, button);
    element.appendChild(button);
  }

  function setMode(next: EditorMode): void {
    mode = next;
    for (const [candidate, button] of buttons) {
      const selected = candidate === next;
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('mode-switcher__button--active', selected);
    }
  }

  setMode(initial);
  parent.appendChild(element);

  return {
    element,
    setMode,
    getMode: () => mode,
    destroy: () => element.remove(),
  };
}
