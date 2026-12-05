// @vitest-environment jsdom
/**
 * Formatting inside the editor, and the integrity of the spans beside it.
 *
 * This is the test that says the new formatting support did not break the
 * editor that was already working. The things worth protecting:
 *
 *   - **The document text stays flat.** A heading is a format, not a `# `
 *     in the text, so the converter still sees ordinary prose.
 *
 *   - **A conversion does not disturb the formatting.** The converted
 *     Bengali is a different length from the Latin it replaced, so every
 *     format range after it has to shift — otherwise a heading would end
 *     up covering the wrong words.
 *
 *   - **A format does not disturb the spans.** Making a word bold must not
 *     un-record it as a converted word, or the one-keystroke revert would
 *     stop working.
 *
 *   - **Undo undoes a format.** The format rides on a transaction effect, so
 *     it is part of the history, and Ctrl+Z takes it back.
 *
 *   - **The one-keystroke revert still wins.** `Mod-z` reverts the last
 *     conversion rather than undoing an ordinary edit, and that has to keep
 *     working when the document also carries formatting.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { undo as undoCommand, redo as redoCommand } from '@codemirror/commands';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { createEditor, type ProbhatEditor } from '../src/editor/view';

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
  const event = new KeyboardEvent('keydown', {
    key: char,
    bubbles: true,
    cancelable: true,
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
 * Select a range of the document.
 */
function select(editor: ProbhatEditor, from: number, to: number): void {
  editor.view.dispatch({ selection: { anchor: from, head: to } });
}

/**
 * Press a key with the platform modifier held.
 *
 * CodeMirror's `Mod-` resolves to Ctrl on Linux and to Meta on macOS, and
 * it builds the lookup name from *both* modifier flags — so setting
 * `ctrlKey` and `metaKey` together would look for `Ctrl-Meta-b` and match
 * nothing. Only the modifier this platform uses is set.
 *
 * @param shift Whether Shift is held as well.
 */
function pressMod(editor: ProbhatEditor, key: string, shift = false): void {
  const isMac = /Mac|iP(hone|ad)/.test(navigator.platform ?? '');
  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey: !isMac,
    metaKey: isMac,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  editor.view.contentDOM.dispatchEvent(event);
}

describe('formatting inside the editor', () => {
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

  it('applies a heading to the line the caret is on', () => {
    insert(editor, 'A heading');
    select(editor, 2, 4);

    expect(editor.applyBlockFormat('h1')).toBe(true);
    expect(editor.formats.blockAt(0)).toBe('h1');
  });

  it('leaves the text itself alone', () => {
    insert(editor, 'A heading');
    select(editor, 2, 4);
    editor.applyBlockFormat('h1');

    // The document is still plain prose: no `#`, no `**`, nothing the
    // converter could trip over.
    expect(editor.getText()).toBe('A heading');
  });

  it('applies bold to the selection', () => {
    insert(editor, 'Make this bold');
    select(editor, 0, 4);
    editor.toggleInlineFormat('bold');

    expect(editor.getFormats().inlines).toEqual([
      { from: 0, to: 4, format: 'bold' },
    ]);
  });

  it('toggles bold off when it is pressed twice', () => {
    insert(editor, 'Make this bold');
    select(editor, 0, 4);
    editor.toggleInlineFormat('bold');
    editor.toggleInlineFormat('bold');

    expect(editor.getFormats().inlines).toHaveLength(0);
  });

  it('does nothing when the selection is empty', () => {
    insert(editor, 'Some text');
    select(editor, 3, 3);

    expect(editor.toggleInlineFormat('bold')).toBe(false);
    expect(editor.getFormats().inlines).toHaveLength(0);
  });

  it('reports the block format at the caret', () => {
    insert(editor, 'First\nSecond');
    select(editor, 0, 0);
    editor.applyBlockFormat('h2');

    expect(editor.formats.blockAt(0)).toBe('h2');
    expect(editor.formats.blockAt(6)).toBe('paragraph');
  });

  it('removes the block format when the paragraph style is chosen', () => {
    insert(editor, 'First\nSecond');
    select(editor, 0, 0);
    editor.applyBlockFormat('h2');
    editor.applyBlockFormat('paragraph');

    expect(editor.formats.blockAt(0)).toBe('paragraph');
    expect(editor.getFormats().blocks).toHaveLength(0);
  });
});

describe('formatting and spans together', () => {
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

  it('shifts a format range past a converted word', () => {
    // "g/ram[r" is 7 characters in Latin and 5 in Bengali, so every format
    // range after it has to move two characters left.
    insert(editor, 'g/ram[r');
    insert(editor, '\nsecond line');

    // The heading covers the second line, which sits after the word that
    // is about to be converted.
    select(editor, 8, 8);
    editor.applyBlockFormat('h2');

    select(editor, 7, 7);
    pressBoundary(editor, ' ');

    // The word became Bengali, and the heading followed it down the
    // document rather than staying where it was. The Bengali is one
    // character shorter than the Latin it replaced, so the heading moved
    // one character right.
    expect(editor.getText()).toBe('গ্রামের \nsecond line');
    expect(editor.getFormats().blocks).toEqual([
      { from: 9, to: 20, format: 'h2' },
    ]);
  });

  it('keeps the span recorded when the text is formatted', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.spans.size).toBe(1);

    select(editor, 0, 5);
    editor.toggleInlineFormat('bold');

    // The format did not un-record the conversion, so the one-keystroke
    // revert still has something to revert.
    expect(editor.spans.size).toBe(1);
  });

  it('reverts the last conversion even when the document is formatted', () => {
    typeWord(editor, 'g/ram[r');
    select(editor, 0, 5);
    editor.toggleInlineFormat('bold');

    pressMod(editor, 'z');

    // The conversion is undone: the Bengali is back to its Latin form.
    expect(editor.getText()).toBe('g/ram[r ');
    expect(editor.spans.size).toBe(0);
  });

  it('still converts a word inside a heading', () => {
    insert(editor, 'g/ram[r');
    select(editor, 0, 0);
    editor.applyBlockFormat('h1');

    // The caret goes back to the end of the word, so the boundary
    // keystroke has a word to convert.
    select(editor, 7, 7);
    pressBoundary(editor, ' ');

    expect(editor.getText()).toBe('গ্রামের ');
    expect(editor.formats.blockAt(0)).toBe('h1');
  });

  it('still converts a word inside a bold run', () => {
    insert(editor, 'g/ram[r');
    select(editor, 0, 7);
    editor.toggleInlineFormat('bold');

    select(editor, 7, 7);
    pressBoundary(editor, ' ');

    expect(editor.getText()).toBe('গ্রামের ');
  });
});

describe('undo and redo of a format', () => {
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

  it('undoes a heading', () => {
    insert(editor, 'A heading');
    select(editor, 0, 0);
    editor.applyBlockFormat('h1');

    expect(editor.formats.blockAt(0)).toBe('h1');

    undoCommand(editor.view);

    expect(editor.formats.blockAt(0)).toBe('paragraph');
  });

  it('redoes a heading', () => {
    insert(editor, 'A heading');
    select(editor, 0, 0);
    editor.applyBlockFormat('h1');
    undoCommand(editor.view);
    redoCommand(editor.view);

    expect(editor.formats.blockAt(0)).toBe('h1');
  });

  it('undoes a bold run', () => {
    insert(editor, 'Make this bold');
    select(editor, 0, 4);
    editor.toggleInlineFormat('bold');

    expect(editor.getFormats().inlines).toHaveLength(1);

    undoCommand(editor.view);

    expect(editor.getFormats().inlines).toHaveLength(0);
  });

  it('leaves the text alone when a format is undone', () => {
    insert(editor, 'Make this bold');
    select(editor, 0, 4);
    editor.toggleInlineFormat('bold');
    undoCommand(editor.view);

    expect(editor.getText()).toBe('Make this bold');
  });
});

describe('the keyboard shortcuts', () => {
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

  it('bolds with Mod-b', () => {
    insert(editor, 'Make this bold');
    select(editor, 0, 4);

    pressMod(editor, 'b');

    expect(editor.getFormats().inlines).toEqual([
      { from: 0, to: 4, format: 'bold' },
    ]);
  });

  it('italicises with Mod-i', () => {
    insert(editor, 'Make this italic');
    select(editor, 0, 4);

    pressMod(editor, 'i');

    expect(editor.getFormats().inlines).toEqual([
      { from: 0, to: 4, format: 'italic' },
    ]);
  });

  it('bullets with Mod-Shift-7', () => {
    insert(editor, 'A list item');
    select(editor, 0, 0);

    pressMod(editor, '7', true);

    expect(editor.formats.blockAt(0)).toBe('bullet');
  });

  it('numbers with Mod-Shift-8', () => {
    insert(editor, 'A list item');
    select(editor, 0, 0);

    pressMod(editor, '8', true);

    expect(editor.formats.blockAt(0)).toBe('number');
  });
});
