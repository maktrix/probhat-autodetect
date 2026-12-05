/**
 * The formatting toolbar.
 *
 * A TinyMCE-shaped strip of controls: a *block* group on the left (the
 * paragraph style, the three heading levels, the quote, and the two list
 * kinds) and an *inline* group on the right (bold, italic).
 *
 * This is a DOM module, and it decides nothing. The formats it offers come
 * from `formatting.ts`; what the current selection already carries comes
 * from the editor's format store; and what to do about a click is handed
 * back to a callback. The only state this module owns is which button
 * reads as pressed, and that is *derived* from the selection rather than
 * stored, so the toolbar and the document can never disagree.
 *
 * ## Why the toolbar lives outside the editor
 *
 * The editor's own click handler deliberately ignores what was clicked: any
 * click inside the editing surface is a click on a word, and opens the
 * word control. A toolbar mounted inside the editor surface would therefore
 * open that popover on every press. This module is mounted in the toolbar
 * row instead, which is a sibling of the editor, and it stops propagation
 * on its own clicks so the editor never sees them.
 */

import {
  BLOCK_FORMATS,
  INLINE_FORMATS,
  type BlockFormat,
  type InlineFormat,
} from './formatting';

/**
 * The labels the block buttons show.
 *
 * The paragraph button shows a word rather than a symbol, because "¶" is
 * the one character in this set that most readers do not know.
 */
const BLOCK_LABELS: Record<BlockFormat, string> = {
  paragraph: 'Body',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  quote: 'Quote',
  bullet: 'Bulleted list',
  number: 'Numbered list',
};

/**
 * The short labels the inline buttons show.
 */
const INLINE_LABELS: Record<InlineFormat, string> = {
  bold: 'Bold',
  italic: 'Italic',
};

/**
 * The glyph each inline button carries.
 *
 * They are letters rather than icon-font glyphs, because a bold `B` and an
 * italic `I` are the marks every reader already knows, and they survive a
 * font that has no icon set installed.
 */
const INLINE_GLYPHS: Record<InlineFormat, string> = {
  bold: 'B',
  italic: 'I',
};

/**
 * What the toolbar reports back to the application.
 */
export interface FormattingToolbarOptions {
  /** The block format the selection currently carries. */
  blockFormat: () => BlockFormat;
  /** Does the selection carry this inline format? */
  hasInline: (format: InlineFormat) => boolean;
  /** The user asked for this block format. */
  onBlock: (format: BlockFormat) => void;
  /** The user asked to toggle this inline format. */
  onInline: (format: InlineFormat) => void;
}

/**
 * The toolbar's element.
 */
export interface FormattingToolbar {
  /** The element holding the controls. */
  readonly element: HTMLElement;
  /** Re-read the selection and update which buttons read as pressed. */
  refresh: () => void;
  /** Remove the toolbar from the DOM. */
  destroy: () => void;
}

/**
 * Create the formatting toolbar.
 *
 * @param parent The element to append the toolbar to.
 * @param options What the toolbar reports and what it asks for.
 */
export function createFormattingToolbar(
  parent: HTMLElement,
  options: FormattingToolbarOptions,
): FormattingToolbar {
  const element = document.createElement('div');
  element.className = 'format-toolbar';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Formatting');

  const blockButtons = new Map<BlockFormat, HTMLButtonElement>();
  const inlineButtons = new Map<InlineFormat, HTMLButtonElement>();

  const blockGroup = group(element, 'Paragraph style');
  const inlineGroup = group(element, 'Character style');

  for (const format of BLOCK_FORMATS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'format-toolbar__button format-toolbar__button--block';
    button.dataset.block = format;
    button.textContent = BLOCK_LABELS[format];
    button.title = BLOCK_LABELS[format];
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      options.onBlock(format);
      refresh();
    });
    blockButtons.set(format, button);
    blockGroup.appendChild(button);
  }

  for (const format of INLINE_FORMATS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'format-toolbar__button format-toolbar__button--inline';
    button.dataset.inline = format;
    button.textContent = INLINE_GLYPHS[format];
    button.title = INLINE_LABELS[format];
    button.setAttribute('aria-label', INLINE_LABELS[format]);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      options.onInline(format);
      refresh();
    });
    inlineButtons.set(format, button);
    inlineGroup.appendChild(button);
  }

  function refresh(): void {
    const current = options.blockFormat();

    for (const [format, button] of blockButtons) {
      const pressed = format === current;
      button.setAttribute('aria-pressed', String(pressed));
      button.classList.toggle('format-toolbar__button--active', pressed);
    }

    for (const [format, button] of inlineButtons) {
      const pressed = options.hasInline(format);
      button.setAttribute('aria-pressed', String(pressed));
      button.classList.toggle('format-toolbar__button--active', pressed);
    }
  }

  refresh();
  parent.appendChild(element);

  return {
    element,
    refresh,
    destroy: () => element.remove(),
  };
}

/**
 * Build one group of controls.
 *
 * A group is a `role="group"` with its own label, so a screen reader
 * announces "Bulleted list, toggle button, pressed" rather than a bare
 * list of anonymous buttons.
 *
 * @param parent The element to append the group to.
 * @param label The group's accessible name.
 */
function group(parent: HTMLElement, label: string): HTMLElement {
  const element = document.createElement('div');
  element.className = 'format-toolbar__group';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', label);
  parent.appendChild(element);
  return element;
}
