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
import { createSettingsPanel } from './editor/settingspanel';
import { loadSettings } from './editor/settings';
import { loadDraftStore, toSourceText } from './editor/drafts';
import {
  EXPORT_MIME_TYPES,
  exportFileName,
  exportText,
  type ExportFormat,
} from './editor/export';
import type { EditorMode } from './editor/modes';

const editorElement = document.querySelector<HTMLElement>('#editor');
const statusElement = document.querySelector<HTMLElement>('#status');
const controlsElement = document.querySelector<HTMLElement>('#controls');
const toolbarElement = document.querySelector<HTMLElement>('#toolbar');

if (!editorElement || !statusElement || !controlsElement || !toolbarElement) {
  throw new Error('The editor shell is missing its mount points.');
}

/*
 * The checks above narrow these to non-null, but TypeScript does not carry
 * that narrowing into the closures below, so the narrowed values are taken
 * into constants here.
 */
const editorMount = editorElement;
const status = statusElement;
const controls = controlsElement;
const toolbar = toolbarElement;

/**
 * The settings are loaded from `localStorage` before the editor is created,
 * so the very first conversion already respects the thresholds and the
 * never-convert list. A storage failure is not fatal — the editor falls
 * back to the defaults.
 *
 * The settings store owns the never-convert list through the ignore list's
 * own persistence, so the list keeps living under `probhat.ignore-list` and
 * the settings document under `probhat.settings` cannot overwrite it.
 */
const settings = loadSettings(window.localStorage);

/**
 * The drafts live under their own keys, and the store resumes the draft
 * that was open when the editor last closed.
 */
const drafts = loadDraftStore(window.localStorage);

/**
 * The mode is not persisted: it is a per-session preference, and the editor
 * starts in automatic mode every time.
 */
let mode: EditorMode = 'auto';

const editor = createEditor(editorMount, {
  lists: emptyWordlists(),
  mode,
  ignoreList: settings.ignoreList,
  onConversion: (report) => {
    status.textContent = `Converted “${report.latin}” → ${report.bengali}`;
    scheduleDraftSave();
  },
  onRevert: (report) => {
    status.textContent = `Reverted “${report.bengali}” → ${report.latin}`;
    scheduleDraftSave();
  },
  onModeChange: (next) => {
    mode = next;
    modeSwitcher.setMode(next);
    status.textContent = modeNote(next);
  },
  onIgnoreChange: (word, ignored) => {
    status.textContent = ignored
      ? `“${word}” will never be converted again.`
      : `“${word}” may be converted again.`;
    // Persist at once, so the list survives a crash as well as a clean exit.
    settings.save();
  },
});

/**
 * The switcher drives the editor, and the editor's own Alt+B shortcut drives
 * the switcher — so the two are always in step.
 */
const modeSwitcher = createModeSwitcher(controls, mode, (next) => {
  editor.setMode(next);
  status.textContent = modeNote(next);
});

/**
 * The settings drawer.
 *
 * It reads and writes the same settings store the editor consults, so a
 * threshold the user moves takes effect on the very next word.
 */
const settingsPanel = createSettingsPanel(document.body, settings, {
  onTuningChange: () => {
    status.textContent = 'Detector settings updated.';
  },
  onNeverConvertChange: () => {
    status.textContent = 'Never-convert list updated.';
  },
  onExport: (json) => {
    downloadText('probhat-settings.json', json, 'application/json');
    status.textContent = 'Settings exported.';
  },
  onImport: (json) => {
    const ok = settings.importJSON(json);
    status.textContent = ok
      ? 'Settings imported.'
      : 'That settings file could not be read.';
    return ok;
  },
  onReset: () => {
    status.textContent = 'Every setting is back to its default.';
  },
});

// --- The toolbar ----------------------------------------------------------

const settingsButton = toolbarButton('Settings', 'settings-panel__open');
settingsButton.addEventListener('click', () => {
  if (settingsPanel.visible) settingsPanel.close();
  else settingsPanel.open();
});

const txtButton = toolbarButton('Export .txt', 'toolbar__export-txt');
txtButton.addEventListener('click', () => {
  void runExport('txt');
});

const docxButton = toolbarButton('Export .docx', 'toolbar__export-docx');
docxButton.addEventListener('click', () => {
  void runExport('docx');
});

toolbar.appendChild(txtButton);
toolbar.appendChild(docxButton);
toolbar.appendChild(settingsButton);

// --- The drafts -----------------------------------------------------------

/**
 * Restore the draft that was open when the editor last closed.
 *
 * The draft is the *source* text — the Latin that produced every converted
 * span — so restoring it puts the editor back to what the user typed and
 * lets the detector run again from scratch. The converted spans are cleared,
 * because the document no longer holds the Bengali they described.
 */
function restoreDraft(): void {
  const text = drafts.readText();
  if (text.length === 0) return;

  editor.view.dispatch({
    changes: { from: 0, to: editor.view.state.doc.length, insert: text },
  });
  editor.spans.clear();
  status.textContent = 'Draft restored.';
}

/**
 * Save the current document as a draft.
 *
 * The Latin source text is stored, not the converted text — see
 * {@link toSourceText}.
 */
function saveDraft(): void {
  const source = toSourceText(editor.getText(), editor.spans.all);
  drafts.saveCurrent(source);
}

/**
 * The auto-save.
 *
 * `localStorage` writes are synchronous, so a conversion on every keystroke
 * would stutter. The save is debounced instead: the draft is written once
 * the typing pauses, and once more when the page goes away.
 */
let draftTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleDraftSave(): void {
  if (draftTimer !== undefined) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = undefined;
    saveDraft();
  }, 800);
}

// --- The export -----------------------------------------------------------

/**
 * Export the document and offer it as a download.
 *
 * @param format The format to export to.
 */
async function runExport(format: ExportFormat): Promise<void> {
  const text = editor.getText();
  status.textContent = `Exporting as .${format}…`;

  try {
    const bytes = await exportText(text, format);
    downloadBytes(exportFileName(format), bytes, EXPORT_MIME_TYPES[format]);
    status.textContent = `Exported as .${format}.`;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    status.textContent = `Export failed: ${message}`;
  }
}

// --- The wordlists --------------------------------------------------------

/**
 * The wordlists load in the background. Until they arrive the detector
 * treats every word as unknown, so conversion is unreliable — the editor
 * says so rather than converting wrongly.
 */
loadWordlists()
  .then((lists) => {
    editor.setWordlists(lists);
    status.textContent = 'Ready.';
    restoreDraft();
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    status.textContent = `Dictionaries failed to load: ${message}`;
  });

// --- Persistence on the way out ------------------------------------------

/**
 * Persist the settings and the draft when the page goes away, in case
 * something changed without going through its own callback.
 */
window.addEventListener('beforeunload', () => {
  settings.save();
  saveDraft();
});

// --- Keyboard shortcuts ---------------------------------------------------

/**
 * The editor owns the keyboard inside the editor. These shortcuts work
 * everywhere, and they do not fire while the user is typing in a field of
 * the settings drawer.
 */
document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;

  // Ctrl+, opens the settings, the way every other application does.
  if (event.key === ',') {
    event.preventDefault();
    if (settingsPanel.visible) settingsPanel.close();
    else settingsPanel.open();
    return;
  }

  // Ctrl+S exports, rather than saving the page — the draft is already
  // saved automatically, and a browser's "save page" dialog is not what
  // the user means here.
  if (event.key === 's') {
    event.preventDefault();
    void runExport('docx');
  }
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

/**
 * Build a toolbar button.
 *
 * @param label The button's text.
 * @param className An extra class for the button.
 */
function toolbarButton(label: string, className: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `toolbar__button ${className}`;
  button.textContent = label;
  return button;
}

/**
 * Offer bytes as a download.
 *
 * @param name The file name.
 * @param bytes The file's contents.
 * @param type The MIME type.
 */
function downloadBytes(name: string, bytes: Uint8Array, type: string): void {
  // A copy into a fresh buffer: `Blob` will not accept a view whose
  // underlying buffer is larger than the view.
  const blob = new Blob([bytes.slice()], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some browsers; a short
  // delay is the usual workaround.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Offer a string as a download.
 *
 * @param name The file name.
 * @param text The file's contents.
 * @param type The MIME type.
 */
function downloadText(name: string, text: string, type: string): void {
  downloadBytes(name, new TextEncoder().encode(text), type);
}
