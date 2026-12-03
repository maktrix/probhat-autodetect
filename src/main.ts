/**
 * The application entry point.
 *
 * This is the only place that wires the DOM to the editor. The conversion
 * logic itself is in `src/core/` and `src/editor/`, both of which are
 * DOM-free.
 */

import '@fontsource/noto-sans-bengali/400.css';
import '@fontsource/noto-sans-bengali/600.css';
import './styles.css';

import { createEditor } from './editor/view';
import { emptyWordlists, loadWordlists } from './editor/wordlists';
import { createModeSwitcher } from './editor/modeswitcher';
import { loadIgnoreList, saveIgnoreList } from './editor/ignorelist';
import type { EditorMode } from './editor/modes';

const editorElement = document.querySelector<HTMLElement>('#editor');
const statusElement = document.querySelector<HTMLElement>('#status');
const controlsElement = document.querySelector<HTMLElement>('#controls');

if (!editorElement || !statusElement || !controlsElement) {
  throw new Error('The editor shell is missing its mount points.');
}

/**
 * The ignore list is loaded from `localStorage` before the editor is created,
 * so the very first conversion already respects it. A storage failure is not
 * fatal — the editor falls back to an empty list.
 */
const ignoreList = loadIgnoreList(window.localStorage);

/**
 * The mode is not persisted: it is a per-session preference, and the editor
 * starts in automatic mode every time.
 */
let mode: EditorMode = 'auto';

const editor = createEditor(editorElement, {
  lists: emptyWordlists(),
  mode,
  ignoreList,
  onConversion: (report) => {
    statusElement.textContent = `Converted “${report.latin}” → ${report.bengali}`;
  },
  onRevert: (report) => {
    statusElement.textContent = `Reverted “${report.bengali}” → ${report.latin}`;
  },
  onModeChange: (next) => {
    mode = next;
    modeSwitcher.setMode(next);
    statusElement.textContent = modeNote(next);
  },
  onIgnoreChange: (word, ignored) => {
    statusElement.textContent = ignored
      ? `“${word}” will never be converted again.`
      : `“${word}” may be converted again.`;
    // Persist at once, so the list survives a crash as well as a clean exit.
    saveIgnoreList(ignoreList, window.localStorage);
  },
});

/**
 * The switcher drives the editor, and the editor's own Alt+B shortcut drives
 * the switcher — so the two are always in step.
 */
const modeSwitcher = createModeSwitcher(controlsElement, mode, (next) => {
  editor.setMode(next);
  statusElement.textContent = modeNote(next);
});

/**
 * The wordlists load in the background. Until they arrive the detector
 * treats every word as unknown, so conversion is unreliable — the editor
 * says so rather than converting wrongly.
 */
loadWordlists()
  .then((lists) => {
    editor.setWordlists(lists);
    statusElement.textContent = 'Ready.';
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    statusElement.textContent = `Dictionaries failed to load: ${message}`;
  });

/**
 * Persist the ignore list when the page goes away, in case it changed
 * without going through the editor's own callback.
 */
window.addEventListener('beforeunload', () => {
  saveIgnoreList(ignoreList, window.localStorage);
});

/**
 * The note shown when the mode changes.
 */
function modeNote(current: EditorMode): string {
  switch (current) {
    case 'auto':
      return 'Auto: Probhat words are converted as they are finished.';
    case 'always-bangla':
      return 'Always Bangla: every eligible word is converted.';
    case 'always-english':
      return 'Always English: nothing is converted.';
  }
}
