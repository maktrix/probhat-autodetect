// @vitest-environment jsdom
/**
 * The Phase 4 controls, exercised through a real CodeMirror instance.
 *
 * This file covers the gestures the user actually makes:
 *
 *   - **Ctrl+Z reverts the last conversion.** Not the ordinary undo — the
 *     conversion alone goes back to its exact original Latin, and the
 *     boundary character stays.
 *   - **Clicking a word opens the inline control**, whose actions toggle the
 *     word and ignore it.
 *   - **Alt+B cycles the mode**, and the mode switcher shows it.
 *   - **Protected text is left alone** — code, quotes, URLs — in the editor
 *     itself, not only in the pure layer.
 *   - **The ignore list persists**, and an ignored word is never converted.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { createEditor, type ProbhatEditor } from '../src/editor/view';
import { createModeSwitcher, type ModeSwitcher } from '../src/editor/modeswitcher';
import { IgnoreList } from '../src/editor/ignorelist';
import type { EditorMode } from '../src/editor/modes';

const DATA_DIR = resolve(__dirname, '..', 'data');

function readList(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf8');
}

const lists: DetectorWordlists = {
  english: parseEnglishWordlist(readList('words.en.txt')),
  bengali: parseWordlist(readList('words.bn.txt')),
};

// jsdom implements neither `Range.getClientRects` nor
// `Element.getClientRects`, which CodeMirror's layout code calls.
const emptyRects = (): DOMRectList => [] as unknown as DOMRectList;
if (typeof Range !== 'undefined') {
  Range.prototype.getClientRects = emptyRects;
  Range.prototype.getBoundingClientRect = (() =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    })) as typeof Range.prototype.getBoundingClientRect;
}
if (typeof Element !== 'undefined') {
  Element.prototype.getClientRects = emptyRects;
}

/**
 * Insert text at the caret, the way the browser would.
 */
function insert(editor: ProbhatEditor, text: string): void {
  const { from, to } = editor.view.state.selection.main;
  editor.view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
  });
}

/**
 * Press the boundary key.
 */
function pressBoundary(editor: ProbhatEditor, char: string): void {
  pressKey(editor, char);
}

/**
 * Press a key with modifiers.
 */
function pressKey(editor: ProbhatEditor, key: string, init: KeyboardEventInit = {}): void {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  editor.view.contentDOM.dispatchEvent(event);
}

/**
 * Type a word and then press the boundary key.
 */
function typeWord(editor: ProbhatEditor, word: string, boundary = ' '): void {
  insert(editor, word);
  pressBoundary(editor, boundary);
}

/**
 * The action buttons the inline control is showing.
 */
function actions(editor: ProbhatEditor): string[] {
  return [...editor.popover.dom.querySelectorAll('button')].map(
    (button) => button.getAttribute('data-action') ?? '',
  );
}

/**
 * Click one of the inline control's actions.
 */
function clickAction(editor: ProbhatEditor, action: string): void {
  const button = editor.popover.dom.querySelector<HTMLButtonElement>(
    `button[data-action="${action}"]`,
  );
  if (!button) throw new Error(`No such action: ${action}`);
  button.click();
}

describe('the one-keystroke revert', () => {
  let parent: HTMLElement;
  let editor: ProbhatEditor;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    editor = createEditor(parent, { lists, mode: 'auto' });
  });

  afterEach(() => {
    editor.destroy();
    parent.remove();
  });

  it('reverts the last conversion to its exact Latin', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');

    pressKey(editor, 'z', { ctrlKey: true });

    // The word is back as it was typed, and the boundary character stays.
    expect(editor.getText()).toBe('g/ram[r ');
  });

  it('leaves the span store consistent after a revert', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.spans.size).toBe(1);

    pressKey(editor, 'z', { ctrlKey: true });
    expect(editor.spans.size).toBe(0);
  });

  it('reverts only the last conversion', () => {
    typeWord(editor, 'g/ram[r');
    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('গ্রামের ইন্দ্রজিৎ ');

    pressKey(editor, 'z', { ctrlKey: true });
    expect(editor.getText()).toBe('গ্রামের In/q/rji* ');
    expect(editor.spans.size).toBe(1);
  });

  it('falls through to the ordinary undo when there is no conversion', () => {
    // The revert declines — nothing was converted — so Ctrl+Z does what the
    // user expects it to do: undo the last edit.
    typeWord(editor, 'hello');
    expect(editor.getText()).toBe('hello ');

    pressKey(editor, 'z', { ctrlKey: true });
    expect(editor.getText()).toBe('hello');
  });

  it('does not clobber a word the user has edited since the conversion', () => {
    typeWord(editor, 'g/ram[r');
    // The user types inside the converted text, so the recorded Bengali no
    // longer matches the document and the revert declines: reverting would
    // throw away the user's own edit.
    insert(editor, 'ক');
    expect(editor.getText()).toBe('গ্রামের ক');

    pressKey(editor, 'z', { ctrlKey: true });

    // Whatever the undo does, the user's own edit must survive. The revert
    // did not silently overwrite it with the original Latin.
    expect(editor.getText()).toContain('ক');
  });

  it('reports the revert', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const reports: string[] = [];
    const reporting = createEditor(host, {
      lists,
      mode: 'auto',
      onRevert: (report) => reports.push(report.latin),
    });

    typeWord(reporting, 'g/ram[r');
    pressKey(reporting, 'z', { ctrlKey: true });
    expect(reports).toEqual(['g/ram[r']);

    reporting.destroy();
    host.remove();
  });
});

describe('the inline word control', () => {
  let parent: HTMLElement;
  let editor: ProbhatEditor;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    editor = createEditor(parent, { lists, mode: 'auto' });
  });

  afterEach(() => {
    editor.destroy();
    parent.remove();
  });

  it('opens over a converted word with a toggle back to Latin', () => {
    typeWord(editor, 'g/ram[r');

    editor.openControlAt(2);
    expect(editor.popover.visible).toBe(true);
    expect(actions(editor)).toEqual(['toggle-to-latin', 'ignore']);
  });

  it('opens over a Latin word with a toggle to Bangla', () => {
    // A word the detector does not recognise is not convertible.
    insert(editor, 'hello');
    editor.openControlAt(1);
    expect(editor.popover.visible).toBe(true);
    expect(actions(editor)).toEqual(['ignore']);
  });

  it('does not open on whitespace', () => {
    insert(editor, 'hello world');
    editor.openControlAt(5);
    expect(editor.popover.visible).toBe(false);
  });

  it('toggles a converted word back to its exact Latin', () => {
    typeWord(editor, 'g/ram[r');
    editor.openControlAt(2);

    clickAction(editor, 'toggle-to-latin');

    expect(editor.getText()).toBe('g/ram[r ');
    expect(editor.spans.size).toBe(0);
  });

  it('records the span when a Latin word is toggled to Bangla', () => {
    // Type the word without a boundary, so the auto-converter leaves it.
    insert(editor, 'g/ram[r');
    editor.openControlAt(2);

    expect(actions(editor)).toEqual(['toggle-to-bangla', 'ignore']);
    clickAction(editor, 'toggle-to-bangla');

    expect(editor.getText()).toBe('গ্রামের');
    expect(editor.spans.size).toBe(1);
    expect(editor.spans.all[0]?.latin).toBe('g/ram[r');
    expect(editor.spans.all[0]?.bengali).toBe('গ্রামের');
  });

  it('does not convert an English word when toggled', () => {
    insert(editor, 'hello');
    editor.openControlAt(1);

    expect(actions(editor)).toEqual(['ignore']);
  });

  it('does not offer a toggle for a protected token', () => {
    insert(editor, 'example.com');
    editor.openControlAt(2);

    expect(actions(editor)).toEqual(['ignore']);
  });

  it('does not offer a toggle for a word inside inline code', () => {
    insert(editor, '`g/ram[r`');
    editor.openControlAt(3);

    expect(actions(editor)).toEqual(['ignore']);
  });

  it('closes the control after an action', () => {
    typeWord(editor, 'g/ram[r');
    editor.openControlAt(2);
    expect(editor.popover.visible).toBe(true);

    clickAction(editor, 'toggle-to-latin');
    expect(editor.popover.visible).toBe(false);
  });

  it('closes the control on Escape', () => {
    typeWord(editor, 'g/ram[r');
    editor.openControlAt(2);
    expect(editor.popover.visible).toBe(true);

    pressKey(editor, 'Escape');
    expect(editor.popover.visible).toBe(false);
  });
});

describe('the mode switcher', () => {
  let parent: HTMLElement;
  let editor: ProbhatEditor;
  let switcher: ModeSwitcher;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    editor = createEditor(parent, { lists, mode: 'auto' });
    switcher = createModeSwitcher(parent, 'auto', (mode) => editor.setMode(mode));
  });

  afterEach(() => {
    switcher.destroy();
    editor.destroy();
    parent.remove();
  });

  it('cycles the mode with Alt+B', () => {
    expect(editor.getMode()).toBe('auto');

    pressKey(editor, 'b', { altKey: true });
    expect(editor.getMode()).toBe('always-bangla');

    pressKey(editor, 'b', { altKey: true });
    expect(editor.getMode()).toBe('always-english');

    pressKey(editor, 'b', { altKey: true });
    expect(editor.getMode()).toBe('auto');
  });

  it('changes the conversion behaviour', () => {
    editor.setMode('always-english');
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('g/ram[r ');

    editor.setMode('always-bangla');
    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('g/ram[r ইন্দ্রজিৎ ');
  });

  it('lists the three modes in switcher order', () => {
    const buttons = [...switcher.element.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Auto',
      'Always Bangla',
      'Always English',
    ]);
  });

  it('marks the active mode', () => {
    const active = () =>
      switcher.element
        .querySelector('button[aria-pressed="true"]')
        ?.getAttribute('data-mode');

    expect(active()).toBe('auto');

    editor.setMode('always-bangla');
    switcher.setMode(editor.getMode());
    expect(active()).toBe('always-bangla');
  });

  it('changes the mode when a button is clicked', () => {
    const button = switcher.element.querySelector<HTMLButtonElement>(
      'button[data-mode="always-english"]',
    );
    button?.click();
    expect(editor.getMode()).toBe('always-english');
  });

  it('reports the mode change', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const seen: EditorMode[] = [];
    const reporting = createEditor(host, {
      lists,
      mode: 'auto',
      onModeChange: (mode) => seen.push(mode),
    });

    pressKey(reporting, 'b', { altKey: true });
    expect(seen).toEqual(['always-bangla']);

    reporting.destroy();
    host.remove();
  });
});

describe('protected text in the editor', () => {
  let parent: HTMLElement;
  let editor: ProbhatEditor;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    editor = createEditor(parent, { lists, mode: 'auto' });
  });

  afterEach(() => {
    editor.destroy();
    parent.remove();
  });

  it('does not convert a word inside inline code', () => {
    insert(editor, '`g/ram[r`');
    pressBoundary(editor, ' ');
    expect(editor.getText()).toBe('`g/ram[r` ');
    expect(editor.spans.size).toBe(0);
  });

  it('does not convert a word inside a fenced code block', () => {
    insert(editor, '```\ng/ram[r\n```');
    pressBoundary(editor, '\n');
    expect(editor.getText()).toContain('g/ram[r');
    expect(editor.spans.size).toBe(0);
  });

  it('does not convert a word inside a quotation', () => {
    insert(editor, '"g/ram[r"');
    pressBoundary(editor, ' ');
    expect(editor.getText()).toBe('"g/ram[r" ');
    expect(editor.spans.size).toBe(0);
  });

  it('does not convert a word inside a block quote', () => {
    insert(editor, '> g/ram[r');
    pressBoundary(editor, '\n');
    expect(editor.getText()).toContain('g/ram[r');
    expect(editor.spans.size).toBe(0);
  });

  it('does not convert a URL', () => {
    typeWord(editor, 'example.com');
    expect(editor.getText()).toBe('example.com ');
    expect(editor.spans.size).toBe(0);
  });

  it('does not convert an email address', () => {
    typeWord(editor, 'user@example.com');
    expect(editor.getText()).toBe('user@example.com ');
    expect(editor.spans.size).toBe(0);
  });

  it('still converts ordinary prose next to protected text', () => {
    insert(editor, '`code` g/ram[r');
    pressBoundary(editor, ' ');
    expect(editor.getText()).toContain('গ্রামের');
    expect(editor.spans.size).toBe(1);
  });
});

describe('the ignore list in the editor', () => {
  let parent: HTMLElement;
  let editor: ProbhatEditor;
  let ignoreList: IgnoreList;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    ignoreList = new IgnoreList();
    editor = createEditor(parent, { lists, mode: 'auto', ignoreList });
  });

  afterEach(() => {
    editor.destroy();
    parent.remove();
  });

  it('does not convert a word on the ignore list', () => {
    ignoreList.add('g/ram[r');
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('g/ram[r ');
    expect(editor.spans.size).toBe(0);
  });

  it('converts the word again once it is un-ignored', () => {
    ignoreList.add('g/ram[r');
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('g/ram[r ');

    ignoreList.remove('g/ram[r');
    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('g/ram[r ইন্দ্রজিৎ ');
  });

  it('ignores the word even in always-bangla mode', () => {
    ignoreList.add('g/ram[r');
    editor.setMode('always-bangla');
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('g/ram[r ');
  });

  it('adds the word to the list when the ignore action is used', () => {
    insert(editor, 'g/ram[r');
    editor.openControlAt(2);

    clickAction(editor, 'ignore');

    expect(ignoreList.has('g/ram[r')).toBe(true);
  });

  it('removes the word from the list when the un-ignore action is used', () => {
    ignoreList.add('g/ram[r');
    insert(editor, 'g/ram[r');
    editor.openControlAt(2);

    expect(actions(editor)).toEqual(['toggle-to-bangla', 'unignore']);
    clickAction(editor, 'unignore');

    expect(ignoreList.has('g/ram[r')).toBe(false);
  });

  it('reports the change', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const seen: [string, boolean][] = [];
    const list = new IgnoreList();
    const reporting = createEditor(host, {
      lists,
      mode: 'auto',
      ignoreList: list,
      onIgnoreChange: (word, ignored) => seen.push([word, ignored]),
    });

    insert(reporting, 'g/ram[r');
    reporting.openControlAt(2);
    clickAction(reporting, 'ignore');

    expect(seen).toEqual([['g/ram[r', true]]);

    reporting.destroy();
    host.remove();
  });

  it('does not convert an ignored word in a later document', () => {
    // The ignore list is consulted before the detector, so a fresh document
    // is affected too.
    ignoreList.add('g/ram[r');

    editor.view.dispatch({
      changes: { from: 0, to: editor.getText().length, insert: 'g/ram[r ' },
      selection: { anchor: 8 },
    });
    pressBoundary(editor, ' ');

    expect(editor.getText()).toBe('g/ram[r  ');
    expect(editor.spans.size).toBe(0);
  });
});
