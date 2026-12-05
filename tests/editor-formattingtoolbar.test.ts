// @vitest-environment jsdom
/**
 * The formatting toolbar.
 *
 * A DOM module, so it is exercised in jsdom. What matters here:
 *
 *   - The toolbar offers every block and inline format, and no others.
 *   - The pressed state is *derived* from what the editor reports, never
 *     stored: a toolbar whose state could drift from the document would
 *     show a heading that is not there.
 *   - A click asks for the format and stops the click from travelling, so
 *     the editor's word control does not open behind the toolbar.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { createFormattingToolbar, type FormattingToolbar } from '../src/editor/formattingtoolbar';
import { BLOCK_FORMATS, INLINE_FORMATS, type BlockFormat, type InlineFormat } from '../src/editor/formatting';

let parent: HTMLElement;
let toolbar: FormattingToolbar;

beforeEach(() => {
  parent = document.createElement('div');
  document.body.appendChild(parent);
});

afterEach(() => {
  toolbar?.destroy();
  parent.remove();
});

/**
 * Build a toolbar over a fixed view of the document.
 *
 * @param block The block format the selection carries.
 * @param inlines The inline formats the selection carries.
 */
function mount(block: BlockFormat = 'paragraph', inlines: InlineFormat[] = []): void {
  toolbar = createFormattingToolbar(parent, {
    blockFormat: () => block,
    hasInline: (format) => inlines.includes(format),
    onBlock: () => {},
    onInline: () => {},
  });
}

describe('the formatting toolbar', () => {
  it('offers a button for every block format', () => {
    mount();
    const buttons = parent.querySelectorAll<HTMLButtonElement>('[data-block]');
    expect(buttons).toHaveLength(BLOCK_FORMATS.length);

    for (const format of BLOCK_FORMATS) {
      expect(parent.querySelector(`[data-block="${format}"]`)).not.toBeNull();
    }
  });

  it('offers a button for every inline format', () => {
    mount();
    const buttons = parent.querySelectorAll<HTMLButtonElement>('[data-inline]');
    expect(buttons).toHaveLength(INLINE_FORMATS.length);

    for (const format of INLINE_FORMATS) {
      expect(parent.querySelector(`[data-inline="${format}"]`)).not.toBeNull();
    }
  });

  it('labels the block buttons in words', () => {
    mount();
    const paragraph = parent.querySelector<HTMLButtonElement>('[data-block="paragraph"]');
    expect(paragraph?.textContent).toBe('Body');
  });

  it('gives the inline buttons the marks a reader knows', () => {
    mount();
    expect(parent.querySelector('[data-inline="bold"]')?.textContent).toBe('B');
    expect(parent.querySelector('[data-inline="italic"]')?.textContent).toBe('I');
  });

  it('marks every button as a toggle for a screen reader', () => {
    mount();
    const buttons = parent.querySelectorAll<HTMLButtonElement>('button');
    expect(buttons.length).toBeGreaterThan(0);

    for (const button of buttons) {
      expect(button.getAttribute('aria-pressed')).not.toBeNull();
    }
  });

  it('presses the block button the selection carries', () => {
    mount('h2');
    expect(parent.querySelector('[data-block="h2"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(parent.querySelector('[data-block="h1"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('presses the inline buttons the selection carries', () => {
    mount('paragraph', ['bold']);
    expect(parent.querySelector('[data-inline="bold"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(parent.querySelector('[data-inline="italic"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('follows the document when the selection changes', () => {
    let block: BlockFormat = 'paragraph';
    toolbar = createFormattingToolbar(parent, {
      blockFormat: () => block,
      hasInline: () => false,
      onBlock: () => {},
      onInline: () => {},
    });

    expect(parent.querySelector('[data-block="paragraph"]')?.getAttribute('aria-pressed')).toBe('true');

    block = 'quote';
    toolbar.refresh();

    expect(parent.querySelector('[data-block="quote"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(parent.querySelector('[data-block="paragraph"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('asks for the block format the user pressed', () => {
    const asked: BlockFormat[] = [];
    toolbar = createFormattingToolbar(parent, {
      blockFormat: () => 'paragraph',
      hasInline: () => false,
      onBlock: (format) => asked.push(format),
      onInline: () => {},
    });

    parent.querySelector<HTMLButtonElement>('[data-block="h1"]')?.click();
    expect(asked).toEqual(['h1']);
  });

  it('asks for the inline format the user pressed', () => {
    const asked: InlineFormat[] = [];
    toolbar = createFormattingToolbar(parent, {
      blockFormat: () => 'paragraph',
      hasInline: () => false,
      onBlock: () => {},
      onInline: (format) => asked.push(format),
    });

    parent.querySelector<HTMLButtonElement>('[data-inline="italic"]')?.click();
    expect(asked).toEqual(['italic']);
  });

  it('does not let the click reach the editor', () => {
    const onParentClick = vi.fn();
    parent.addEventListener('click', onParentClick);

    toolbar = createFormattingToolbar(parent, {
      blockFormat: () => 'paragraph',
      hasInline: () => false,
      onBlock: () => {},
      onInline: () => {},
    });

    parent.querySelector<HTMLButtonElement>('[data-block="h1"]')?.click();

    // The click stopped inside the toolbar, so it never reached the
    // element the editor is mounted in — which is what would otherwise
    // open the word control on every press.
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('removes itself from the DOM when destroyed', () => {
    mount();
    expect(parent.querySelector('.format-toolbar')).not.toBeNull();

    toolbar.destroy();
    expect(parent.querySelector('.format-toolbar')).toBeNull();
  });
});
