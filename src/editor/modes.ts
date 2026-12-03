/**
 * The editor's operating modes.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * Three modes, in the order the switcher shows them:
 *
 *   - `auto` — the detector decides. This is the default, and the only mode
 *     in which a wrong guess is possible.
 *   - `always-bangla` — every eligible word becomes Bengali, whatever the
 *     detector thinks. Useful when the user is writing Bengali prose and
 *     does not want to think about the mode.
 *   - `always-english` — nothing is converted. Useful when the user is
 *     writing English prose and wants the editor out of the way.
 *
 * The modes cycle in that order, which is what the `Alt+B` shortcut does.
 */

import type { EditorMode } from './decision';

/**
 * The modes, in switcher order.
 */
export const EDITOR_MODES: readonly EditorMode[] = ['auto', 'always-bangla', 'always-english'];

/**
 * The label each mode is shown under.
 */
export const MODE_LABELS: Record<EditorMode, string> = {
  auto: 'Auto',
  'always-bangla': 'Always Bangla',
  'always-english': 'Always English',
};

/**
 * The next mode in the cycle.
 *
 * The cycle wraps around: `always-english` is followed by `auto`.
 *
 * @param mode The current mode.
 */
export function nextMode(mode: EditorMode): EditorMode {
  const index = EDITOR_MODES.indexOf(mode);
  const next = EDITOR_MODES[(index + 1) % EDITOR_MODES.length];
  // `indexOf` returns -1 for a mode that is not in the list, and
  // `EDITOR_MODES[-1 + 1]` would be the first mode, which is the right
  // fallback anyway. But an unknown mode should land on `auto` rather than
  // on whatever happens to be first.
  return mode === undefined ? 'auto' : next ?? 'auto';
}

/**
 * A one-line description of what the mode does, for the status line.
 *
 * @param mode The mode to describe.
 */
export function describeMode(mode: EditorMode): string {
  switch (mode) {
    case 'always-bangla':
      return 'Every eligible word is converted to Bangla.';
    case 'always-english':
      return 'Nothing is converted. Words stay as typed.';
    case 'auto':
    default:
      return 'Probhat words are detected and converted.';
  }
}

export type { EditorMode };
