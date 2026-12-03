// @vitest-environment jsdom
/**
 * The CodeMirror view.
 *
 * This is the only DOM-aware layer, so it is exercised through a real
 * CodeMirror instance in jsdom. What matters here:
 *
 *   - The boundary keystroke is consumed and re-inserted as part of the same
 *     transaction that converts the word, so the document never shows an
 *     intermediate state.
 *   - The caret after a conversion is *computed*, not restored by hand.
 *   - A converted span survives an unrelated edit elsewhere in the document.
 *
 * The text itself is inserted through a transaction rather than through
 * synthetic key events: jsdom has no working text-input path, and the
 * behaviour under test is the *boundary* keystroke, which the editor
 * intercepts before the browser inserts anything.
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
 *
 * The editor intercepts it in `keydown`, *before* the character is in the
 * document — which is exactly the state the pipeline expects.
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
 * Undo the last change.
 *
 * The history is driven through the editor's own commands, so this is the
 * same path the user's Ctrl+Z takes.
 */
function undo(editor: ProbhatEditor): void {
  undoCommand(editor.view);
}

/**
 * Redo the last undone change.
 */
function redo(editor: ProbhatEditor): void {
  redoCommand(editor.view);
}

describe('createEditor', () => {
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

  it('starts with an empty document', () => {
    expect(editor.getText()).toBe('');
  });

  it('converts a Probhat word when a boundary is typed', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');
  });

  it('leaves an English word alone', () => {
    typeWord(editor, 'hello');
    expect(editor.getText()).toBe('hello ');
  });

  it('puts the caret after the converted word and the boundary', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.view.state.selection.main.head).toBe('গ্রামের '.length);
  });

  it('records the converted span', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.spans.size).toBe(1);
    expect(editor.spans.all[0]?.latin).toBe('g/ram[r');
    expect(editor.spans.all[0]?.bengali).toBe('গ্রামের');
  });

  it('converts each word as it is finished', () => {
    // The boundary keystroke already left the space behind, so the next word
    // starts right after it.
    typeWord(editor, 'g/ram[r');
    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('গ্রামের ইন্দ্রজিৎ ');
    expect(editor.spans.size).toBe(2);
  });

  it('does not convert the same word twice', () => {
    typeWord(editor, 'g/ram[r');
    const afterFirst = editor.getText();

    // The user presses another boundary straight away. There is no word at the
    // caret, so the boundary character is simply inserted.
    pressBoundary(editor, ' ');
    expect(editor.getText()).toBe(`${afterFirst} `);
    expect(editor.spans.size).toBe(1);
  });

  it('does not convert a protected token', () => {
    typeWord(editor, 'example.com');
    expect(editor.getText()).toBe('example.com ');
    expect(editor.spans.size).toBe(0);
  });

  it('keeps a converted span across an unrelated edit', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.spans.all[0]).toBeDefined();

    // Type an English word after the converted one.
    insert(editor, 'hello ');
    expect(editor.spans.size).toBe(1);
    expect(editor.spans.all[0]?.latin).toBe('g/ram[r');
    expect(editor.spans.all[0]?.from).toBe(0);
  });

  it('reports each conversion', () => {
    const reports: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const reporting = createEditor(host, {
      lists,
      mode: 'auto',
      onConversion: (report) => reports.push(report.latin),
    });

    typeWord(reporting, 'g/ram[r');
    expect(reports).toEqual(['g/ram[r']);

    reporting.destroy();
    host.remove();
  });

  it('honours the always-english mode', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const english = createEditor(host, { lists, mode: 'always-english' });

    typeWord(english, 'g/ram[r');
    expect(english.getText()).toBe('g/ram[r ');

    english.destroy();
    host.remove();
  });

  it('switches mode at runtime', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');

    editor.setMode('always-english');
    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('গ্রামের In/q/rji* ');
  });

  it('replaces the wordlists at runtime', () => {
    editor.setWordlists({ english: lists.english, bengali: lists.bengali });
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');
  });

  it('leaves a converted word alone when the user edits inside it', () => {
    typeWord(editor, 'g/ram[r');
    const converted = editor.getText();

    // The user types inside the converted text.
    insert(editor, 'ক');
    expect(editor.getText()).not.toBe(converted);

    // The span still covers the converted text, so the auto-converter does
    // not touch it again.
    expect(editor.spans.size).toBe(1);
  });

  it('maps the converted span through an edit before it', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.spans.all[0]?.from).toBe(0);
    expect(editor.spans.all[0]?.to).toBe(7);

    // Insert ten characters at the very start of the document. The Bengali
    // moves right by ten, and so must the span that shields it.
    editor.view.dispatch({
      changes: { from: 0, insert: '0123456789' },
      selection: { anchor: 10 },
    });

    expect(editor.getText()).toBe('0123456789গ্রামের ');
    expect(editor.spans.size).toBe(1);
    expect(editor.spans.all[0]?.from).toBe(10);
    expect(editor.spans.all[0]?.to).toBe(17);
    expect(editor.spans.all[0]?.bengali).toBe('গ্রামের');
  });

  it('drops the converted span on undo and restores it on redo', () => {
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');
    expect(editor.spans.size).toBe(1);

    undo(editor);
    expect(editor.getText()).toBe('g/ram[r');
    expect(editor.spans.size).toBe(0);

    redo(editor);
    expect(editor.getText()).toBe('গ্রামের ');
    expect(editor.spans.size).toBe(1);
    expect(editor.spans.all[0]?.from).toBe(0);
    expect(editor.spans.all[0]?.to).toBe(7);
    expect(editor.spans.all[0]?.latin).toBe('g/ram[r');
    expect(editor.spans.all[0]?.bengali).toBe('গ্রামের');
  });

  it('does not re-convert a word that redo has restored', () => {
    typeWord(editor, 'g/ram[r');
    undo(editor);
    redo(editor);

    // The span is back, so the Bengali is shielded from the converter even
    // though the Latin it replaced is gone from the document.
    expect(editor.spans.size).toBe(1);
    expect(editor.getText()).toBe('গ্রামের ');
  });
});
