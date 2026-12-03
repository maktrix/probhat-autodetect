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

const editorElement = document.querySelector<HTMLElement>('#editor');
const statusElement = document.querySelector<HTMLElement>('#status');

if (!editorElement || !statusElement) {
  throw new Error('The editor shell is missing its mount points.');
}

const editor = createEditor(editorElement, {
  lists: emptyWordlists(),
  mode: 'auto',
  onConversion: (report) => {
    statusElement.textContent = `Converted “${report.latin}” → ${report.bengali}`;
  },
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
