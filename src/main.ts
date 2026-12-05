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
import { loadDraftStore, toSourceFormats, toSourceText } from './editor/drafts';
import { createDraftSwitcher } from './editor/draftswitcher';
import { createFormattingToolbar, type FormattingToolbar } from './editor/formattingtoolbar';
import type { BlockFormat, InlineFormat } from './editor/formatting';
import { emptyFormats } from './editor/formatting';
import {
  EXPORT_MIME_TYPES,
  exportFileName,
  exportText,
  type ExportFormat,
} from './editor/export';
import { MODE_LABELS, type EditorMode } from './editor/modes';

const editorElement = document.querySelector<HTMLElement>('#editor');
const statusElement = document.querySelector<HTMLElement>('#status');
const controlsElement = document.querySelector<HTMLElement>('#controls');
const toolbarElement = document.querySelector<HTMLElement>('#toolbar');
const statusModeElement = document.querySelector<HTMLElement>('#status-mode');
const statusCountsElement = document.querySelector<HTMLElement>('#status-counts');
const statusDraftElement = document.querySelector<HTMLElement>('#status-draft');

if (
  !editorElement ||
  !statusElement ||
  !controlsElement ||
  !toolbarElement ||
  !statusModeElement ||
  !statusCountsElement ||
  !statusDraftElement
) {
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
const statusMode = statusModeElement;
const statusCounts = statusCountsElement;
const statusDraft = statusDraftElement;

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

/**
 * The formatting toolbar.
 *
 * It is created after the editor, but the editor's `onChange` may fire
 * before that, so the variable is declared here and assigned below. The
 * status bar does not depend on the toolbar, so a refresh before the
 * toolbar exists is still correct.
 */
let formattingToolbar: FormattingToolbar | undefined;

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
    refreshStatus();
  },
  onIgnoreChange: (word, ignored) => {
    status.textContent = ignored
      ? `“${word}” will never be converted again.`
      : `“${word}” may be converted again.`;
    // Persist at once, so the list survives a crash as well as a clean exit.
    settings.save();
  },
  onChange: () => {
    refreshStatus();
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

/**
 * The toolbar is three groups: the formatting controls, the document
 * actions, and the file actions. They are separated by a hairline rule, so
 * the eye reads them as three different kinds of thing rather than as one
 * row of eleven buttons.
 */
const formatGroup = toolbarGroup('Formatting');
const documentGroup = toolbarGroup('Document');
const fileGroup = toolbarGroup('File');

/**
 * The formatting toolbar.
 *
 * It asks the editor what the selection carries and tells the editor what
 * the user asked for; it keeps no state of its own.
 */
formattingToolbar = createFormattingToolbar(formatGroup, {
  blockFormat: () => editor.formats.blockAt(editor.view.state.selection.main.from),
  hasInline: (format: InlineFormat) => {
    const selection = editor.view.state.selection.main;
    return editor.formats.coversInline(selection.from, selection.to, format);
  },
  onBlock: (format: BlockFormat) => {
    editor.applyBlockFormat(format);
    scheduleDraftSave();
  },
  onInline: (format: InlineFormat) => {
    editor.toggleInlineFormat(format);
    scheduleDraftSave();
  },
});

const settingsButton = toolbarButton('Settings', 'settings-panel__open');
settingsButton.addEventListener('click', () => {
  if (settingsPanel.visible) settingsPanel.close();
  else settingsPanel.open();
});

const draftsButton = toolbarButton('Drafts', 'draft-panel__open');
draftsButton.addEventListener('click', () => {
  if (draftSwitcher.visible) draftSwitcher.close();
  else draftSwitcher.open();
});

const txtButton = toolbarButton('Export .txt', 'toolbar__export-txt');
txtButton.addEventListener('click', () => {
  void runExport('txt');
});

const odtButton = toolbarButton('Export .odt', 'toolbar__export-odt');
odtButton.addEventListener('click', () => {
  void runExport('odt');
});

documentGroup.appendChild(draftsButton);
documentGroup.appendChild(settingsButton);
fileGroup.appendChild(txtButton);
fileGroup.appendChild(odtButton);

// --- The drafts -----------------------------------------------------------

/**
 * Restore the draft that was open when the editor last closed.
 *
 * The draft is the *source* text — the Latin that produced every converted
 * span — so restoring it puts the editor back to what the user typed and
 * lets the detector run again from scratch. The converted spans are cleared,
 * because the document no longer holds the Bengali they described, and the
 * formatting is restored alongside the text, because the draft stored it in
 * the same source coordinates.
 */
function restoreDraft(): void {
  const draft = drafts.readDraft();
  if (!draft || draft.text.length === 0) return;

  editor.view.dispatch({
    changes: { from: 0, to: editor.view.state.doc.length, insert: draft.text },
  });
  editor.spans.clear();
  editor.setFormats(draft.formats);
  status.textContent = 'Draft restored.';
}

/**
 * Save the current document as a draft.
 *
 * The Latin source text is stored, not the converted text — see
 * {@link toSourceText}. The formatting is stored in the same source
 * coordinates, so it is mapped back through the span substitution with
 * {@link toSourceFormats}.
 */
function saveDraft(): void {
  const source = toSourceText(editor.getText(), editor.spans.all);
  const formats = toSourceFormats(editor.getText(), editor.spans.all, editor.getFormats());
  drafts.saveCurrent(source, undefined, formats);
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

/**
 * The draft switcher.
 *
 * The switcher knows nothing about drafts beyond their names, so all the
 * saving and loading happens here: the panel reports the name the user
 * picked, and this code moves the document over.
 */
const draftSwitcher = createDraftSwitcher(document.body, drafts, {
  onOpen: (name) => {
    openDraft(name);
  },
  onCreate: (name) => {
    createDraft(name);
  },
  onDelete: (name) => {
    deleteDraft(name);
  },
  onRename: (from, to) => {
    renameDraft(from, to);
  },
});

/**
 * Put a draft's text into the editor, replacing whatever is there.
 *
 * The draft holds the *source* text, so the converted spans are cleared and
 * the detector gets to run again from scratch on the restored document.
 *
 * @param name The draft to open.
 */
function openDraft(name: string): void {
  // The draft being left is saved first, so its text is not lost by the
  // switch.
  saveDraft();

  drafts.select(name);

  const draft = drafts.readDraft(name);
  const text = draft?.text ?? '';

  editor.view.dispatch({
    changes: { from: 0, to: editor.view.state.doc.length, insert: text },
  });
  editor.spans.clear();
  editor.setFormats(draft?.formats ?? emptyFormats());

  status.textContent = `Opened the draft “${name}”.`;
  draftSwitcher.refresh();
  refreshStatus();
}

/**
 * Make a new draft and open it.
 *
 * The name is taken as given, except that an empty one is refused and a
 * duplicate of an existing draft is given a number, so the user cannot
 * quietly destroy a draft by typing a name that is already taken.
 *
 * @param name The new draft's name.
 */
function createDraft(name: string): void {
  const wanted = name.trim();
  if (wanted.length === 0) return;

  saveDraft();

  const unique = uniqueDraftName(wanted);
  drafts.save(unique, '');
  drafts.select(unique);

  // The new draft is empty, so the editor is cleared rather than filled
  // with the outgoing document.
  editor.view.dispatch({
    changes: { from: 0, to: editor.view.state.doc.length, insert: '' },
  });
  editor.spans.clear();
  editor.setFormats(emptyFormats());

  status.textContent = `Created the draft “${unique}”.`;
  draftSwitcher.refresh();
  refreshStatus();
}

/**
 * A name that no draft is using yet.
 *
 * @param wanted The name the user asked for.
 */
function uniqueDraftName(wanted: string): string {
  const base = wanted.toLowerCase();
  if (!drafts.has(base)) return base;

  let counter = 2;
  while (drafts.has(`${base} ${counter}`)) counter += 1;
  return `${base} ${counter}`;
}

/**
 * Delete a draft.
 *
 * Deleting the draft that is open empties the editor; deleting another one
 * leaves the document alone.
 *
 * @param name The draft to delete.
 */
function deleteDraft(name: string): void {
  const wasCurrent = name === drafts.currentName;

  drafts.remove(name);

  if (!wasCurrent) {
    status.textContent = `Deleted the draft “${name}”.`;
    draftSwitcher.refresh();
    return;
  }

  // The open draft is gone, so the editor is emptied and the pointer moved
  // to another draft — the default one, if any is left.
  const next = drafts.names()[0] ?? drafts.currentName;
  drafts.select(next);
  editor.view.dispatch({
    changes: { from: 0, to: editor.view.state.doc.length, insert: '' },
  });
  editor.spans.clear();
  editor.setFormats(emptyFormats());

  status.textContent = `Deleted the draft “${name}”.`;
  draftSwitcher.refresh();
  refreshStatus();
}

/**
 * Rename a draft.
 *
 * @param from The draft's current name.
 * @param to The new name.
 */
function renameDraft(from: string, to: string): void {
  const wanted = to.trim();
  if (wanted.length === 0) return;

  if (!drafts.rename(from, wanted)) {
    status.textContent = `The draft “${wanted}” already exists.`;
    draftSwitcher.refresh();
    return;
  }

  status.textContent = `Renamed the draft to “${wanted}”.`;
  draftSwitcher.refresh();
}

// --- The export -----------------------------------------------------------

/**
 * Export the document and offer it as a download.
 *
 * The `.txt` export is plain text and carries no formatting; the `.odt`
 * export carries the document's structure, so the formats go with it.
 *
 * @param format The format to export to.
 */
async function runExport(format: ExportFormat): Promise<void> {
  const text = editor.getText();
  status.textContent = `Exporting as .${format}…`;

  try {
    const bytes = await exportText(text, format, editor.getFormats());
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
    refreshStatus();
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    status.textContent = `Dictionaries failed to load: ${message}`;
  });

// The status bar shows the draft that is open, so it is filled in as soon
// as the shell is up rather than waiting for the dictionaries.
refreshStatus();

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
    void runExport('odt');
    return;
  }

  // Ctrl+D opens the draft switcher, the way every other application
  // reaches its documents.
  if (event.key === 'd') {
    event.preventDefault();
    if (draftSwitcher.visible) draftSwitcher.close();
    else draftSwitcher.open();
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

// --- The status bar -------------------------------------------------------

/**
 * Refresh the status bar and the formatting toolbar.
 *
 * The status bar is a strip of quiet facts, so it is rebuilt from the
 * editor's own state on every change rather than kept in step by hand. The
 * toolbar is refreshed at the same time, because what it shows pressed is
 * derived from the selection in exactly the same way.
 */
function refreshStatus(): void {
  const text = editor.getText();

  statusMode.textContent = MODE_LABELS[mode];
  statusCounts.textContent = `${countWords(text)} words · ${text.length} characters`;
  statusDraft.textContent = drafts.currentName;

  formattingToolbar?.refresh();
}

/**
 * Count the words in the document.
 *
 * A word is a run of non-space characters, which is close enough to what a
 * reader counts and needs no dictionary.
 *
 * @param text The document text.
 */
function countWords(text: string): number {
  const words = text.trim().split(/\s+/).filter((word) => word.length > 0);
  return words.length;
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
 * Build a toolbar group.
 *
 * @param label The group's accessible name.
 */
function toolbarGroup(label: string): HTMLElement {
  const group = document.createElement('div');
  group.className = 'toolbar__group';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  toolbar.appendChild(group);
  return group;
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
