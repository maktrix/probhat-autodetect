/**
 * The settings drawer.
 *
 * A panel the user opens to manage the "never convert" list, adjust the
 * detector's thresholds, and export or import the settings as JSON.
 *
 * The panel makes no decisions: the values live in a {@link SettingsStore},
 * and the panel reads them and writes them back. The only thing the panel
 * adds is the *presentation* — the sliders, the list of never-convert
 * entries, and the buttons.
 *
 * The drawer is a plain `div` appended to the document body, with the
 * `hidden` attribute doing the showing and hiding. It closes on Escape and
 * on a click on the backdrop, and it never steals focus from the editor
 * while it is closed.
 */

import {
  TUNING_BOUNDS,
  type SettingsStore,
  type TuningSettings,
} from './settings';

/**
 * The panel's element and the things it does.
 */
export interface SettingsPanel {
  /** The element holding the drawer. */
  readonly element: HTMLElement;
  /** Show the drawer. */
  open: () => void;
  /** Hide the drawer. */
  close: () => void;
  /** Is the drawer showing? */
  readonly visible: boolean;
  /** Re-read the settings and redraw. */
  refresh: () => void;
  /** Remove the drawer from the DOM. */
  destroy: () => void;
}

/**
 * What the panel does when the user changes something.
 */
export interface SettingsPanelHandlers {
  /** The tuning changed. */
  onTuningChange?: (tuning: TuningSettings) => void;
  /** The never-convert list changed. */
  onNeverConvertChange?: () => void;
  /** The user asked to export the settings. */
  onExport?: (json: string) => void;
  /** The user asked to import settings from a JSON string. */
  onImport?: (json: string) => boolean;
  /** The user asked to reset every setting. */
  onReset?: () => void;
}

/**
 * The slider rows the panel shows.
 *
 * Each row knows the setting it edits, its label, and the bounds the
 * slider enforces. Keeping them in one table means the panel and the
 * settings store cannot disagree about what is adjustable.
 */
const TUNING_ROWS = [
  {
    key: 'contextRadius',
    label: 'Context window',
    hint: 'How many words on each side the detector reads for context.',
  },
  {
    key: 'contextDensityThreshold',
    label: 'Context density',
    hint: 'How much of the window must look Probhat before an ambiguous word is treated as Probhat.',
  },
  {
    key: 'contextDecay',
    label: 'Context decay',
    hint: 'How quickly a distant word stops counting. 1 counts every word equally; lower values favour nearby words.',
  },
  {
    key: 'minConfidence',
    label: 'Confidence floor',
    hint: 'A Probhat verdict below this confidence is withheld rather than acted on.',
  },
] as const;

/**
 * Create the settings drawer.
 *
 * @param parent The element to append the drawer to.
 * @param store The settings the panel reads and writes.
 * @param handlers What the panel's actions do.
 */
export function createSettingsPanel(
  parent: HTMLElement,
  store: SettingsStore,
  handlers: SettingsPanelHandlers = {},
): SettingsPanel {
  const element = document.createElement('div');
  element.className = 'settings-panel';
  element.hidden = true;
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-modal', 'false');
  element.setAttribute('aria-label', 'Settings');

  const backdrop = document.createElement('div');
  backdrop.className = 'settings-panel__backdrop';

  const panel = document.createElement('div');
  panel.className = 'settings-panel__body';

  element.appendChild(backdrop);
  element.appendChild(panel);

  parent.appendChild(element);

  /** The sliders, so the redraw can update them in place. */
  const sliders = new Map<keyof TuningSettings, HTMLInputElement>();

  /** The never-convert list's container. */
  const listElement = document.createElement('ul');
  listElement.className = 'settings-panel__list';

  /**
   * Redraw the whole panel.
   */
  function refresh(): void {
    panel.replaceChildren();

    panel.appendChild(
      heading('Settings', 'settings-panel__title'),
    );

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'settings-panel__close';
    closeButton.textContent = 'Close';
    closeButton.addEventListener('click', () => close());
    panel.appendChild(closeButton);

    // --- The never-convert list -------------------------------------------
    panel.appendChild(sectionTitle('Never convert'));
    panel.appendChild(
      paragraph(
        'These words are never converted, whatever the detector thinks. Click one to remove it.',
      ),
    );
    panel.appendChild(listElement);
    renderNeverConvert();

    const addRow = document.createElement('div');
    addRow.className = 'settings-panel__add';

    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'settings-panel__input';
    addInput.placeholder = 'word';
    addInput.setAttribute('aria-label', 'Word to never convert');

    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'settings-panel__button';
    addButton.textContent = 'Add';
    addButton.addEventListener('click', () => {
      const word = addInput.value.trim();
      if (word.length === 0) return;
      if (store.ignoreList.add(word)) {
        store.save();
        handlers.onNeverConvertChange?.();
        renderNeverConvert();
      }
      addInput.value = '';
    });

    addRow.appendChild(addInput);
    addRow.appendChild(addButton);
    panel.appendChild(addRow);

    // --- The detector's tuning --------------------------------------------
    panel.appendChild(sectionTitle('Detector'));
    panel.appendChild(
      paragraph(
        'The detector converts a word when the text around it looks like Probhat. These are the thresholds it uses.',
      ),
    );

    const tuning = store.getTuning();
    for (const row of TUNING_ROWS) {
      const bounds = TUNING_BOUNDS[row.key];
      const value = tuning[row.key];

      const wrap = document.createElement('div');
      wrap.className = 'settings-panel__field';

      const label = document.createElement('label');
      label.className = 'settings-panel__label';
      label.textContent = row.label;

      const readout = document.createElement('output');
      readout.className = 'settings-panel__value';
      readout.textContent = formatValue(row.key, value);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'settings-panel__slider';
      slider.min = String(bounds.min);
      slider.max = String(bounds.max);
      slider.step = String(bounds.step);
      slider.value = String(value);
      slider.dataset.setting = row.key;
      slider.setAttribute('aria-label', row.label);
      slider.addEventListener('input', () => {
        const next = Number(slider.value);
        readout.textContent = formatValue(row.key, next);
        store.setTuning({ [row.key]: next });
        store.save();
        handlers.onTuningChange?.(store.getTuning());
      });

      const hint = document.createElement('p');
      hint.className = 'settings-panel__hint';
      hint.textContent = row.hint;

      label.appendChild(readout);
      wrap.appendChild(label);
      wrap.appendChild(slider);
      wrap.appendChild(hint);
      panel.appendChild(wrap);

      sliders.set(row.key, slider);
    }

    const resetTuningButton = document.createElement('button');
    resetTuningButton.type = 'button';
    resetTuningButton.className = 'settings-panel__button';
    resetTuningButton.textContent = 'Reset detector settings';
    resetTuningButton.addEventListener('click', () => {
      store.resetTuning();
      store.save();
      handlers.onTuningChange?.(store.getTuning());
      refresh();
    });
    panel.appendChild(resetTuningButton);

    // --- Import and export -------------------------------------------------
    panel.appendChild(sectionTitle('Your settings'));
    panel.appendChild(
      paragraph(
        'Export a copy of these settings, or paste one in to restore them on another device.',
      ),
    );

    const importArea = document.createElement('textarea');
    importArea.className = 'settings-panel__textarea';
    importArea.rows = 5;
    importArea.placeholder = 'Paste exported settings here…';
    importArea.setAttribute('aria-label', 'Settings JSON');
    panel.appendChild(importArea);

    const importRow = document.createElement('div');
    importRow.className = 'settings-panel__actions';

    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.className = 'settings-panel__button';
    exportButton.textContent = 'Export settings';
    exportButton.addEventListener('click', () => {
      const json = store.toJSONString();
      importArea.value = json;
      handlers.onExport?.(json);
    });

    const importButton = document.createElement('button');
    importButton.type = 'button';
    importButton.className = 'settings-panel__button';
    importButton.textContent = 'Import settings';
    importButton.addEventListener('click', () => {
      const ok = handlers.onImport?.(importArea.value) ?? store.importJSON(importArea.value);
      if (ok) {
        store.save();
        handlers.onNeverConvertChange?.();
        handlers.onTuningChange?.(store.getTuning());
        refresh();
      } else {
        importArea.setAttribute('aria-invalid', 'true');
      }
    });

    const resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.className = 'settings-panel__button settings-panel__button--danger';
    resetButton.textContent = 'Reset everything';
    resetButton.addEventListener('click', () => {
      store.reset();
      store.save();
      handlers.onNeverConvertChange?.();
      handlers.onTuningChange?.(store.getTuning());
      handlers.onReset?.();
      refresh();
    });

    importRow.appendChild(exportButton);
    importRow.appendChild(importButton);
    importRow.appendChild(resetButton);
    panel.appendChild(importRow);
  }

  /**
   * Draw the never-convert list.
   */
  function renderNeverConvert(): void {
    listElement.replaceChildren();

    const words = store.ignoreList.toArray();
    if (words.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'settings-panel__list-empty';
      empty.textContent = 'Nothing is on the list.';
      listElement.appendChild(empty);
      return;
    }

    for (const word of words) {
      const item = document.createElement('li');
      item.className = 'settings-panel__list-item';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-panel__list-remove';
      button.dataset.word = word;
      button.textContent = word;
      button.setAttribute('aria-label', `Remove ${word} from the never-convert list`);
      button.addEventListener('click', () => {
        if (store.ignoreList.remove(word)) {
          store.save();
          handlers.onNeverConvertChange?.();
          renderNeverConvert();
        }
      });

      item.appendChild(button);
      listElement.appendChild(item);
    }
  }

  /**
   * Show the drawer.
   */
  function open(): void {
    refresh();
    element.hidden = false;
  }

  /**
   * Hide the drawer.
   */
  function close(): void {
    element.hidden = true;
  }

  backdrop.addEventListener('click', () => close());

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !element.hidden) {
      close();
    }
  });

  return {
    element,
    open,
    close,
    get visible(): boolean {
      return !element.hidden;
    },
    refresh,
    destroy: () => element.remove(),
  };
}

/**
 * Format a tuning value for display.
 */
function formatValue(key: keyof TuningSettings, value: number): string {
  if (key === 'contextRadius') return `${value} word${value === 1 ? '' : 's'}`;
  return value.toFixed(2);
}

/**
 * Build a heading.
 */
function heading(text: string, className: string): HTMLElement {
  const element = document.createElement('h2');
  element.className = className;
  element.textContent = text;
  return element;
}

/**
 * Build a section title.
 */
function sectionTitle(text: string): HTMLElement {
  const element = document.createElement('h3');
  element.className = 'settings-panel__section';
  element.textContent = text;
  return element;
}

/**
 * Build a paragraph of explanatory text.
 */
function paragraph(text: string): HTMLElement {
  const element = document.createElement('p');
  element.className = 'settings-panel__text';
  element.textContent = text;
  return element;
}
