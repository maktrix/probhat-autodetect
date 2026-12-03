// @vitest-environment jsdom
/**
 * The persisted ignore list, end to end.
 *
 * The requirement is that "Never convert this word" persists in
 * `localStorage` and skips future conversion. This file follows that whole
 * path: a word is ignored through the editor's inline control, the list is
 * written to storage, a *new* editor is created from that storage, and the
 * word is still not converted.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseEnglishWordlist, parseWordlist } from '../src/core/wordlists';
import type { DetectorWordlists } from '../src/core/detector';
import { createEditor, type ProbhatEditor } from '../src/editor/view';
import {
  IGNORE_LIST_KEY,
  IgnoreList,
  loadIgnoreList,
  saveIgnoreList,
} from '../src/editor/ignorelist';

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
 * Click one of the inline control's actions.
 */
function clickAction(editor: ProbhatEditor, action: string): void {
  const button = editor.popover.dom.querySelector<HTMLButtonElement>(
    `button[data-action="${action}"]`,
  );
  if (!button) throw new Error(`No such action: ${action}`);
  button.click();
}

describe('the persisted ignore list', () => {
  let parent: HTMLElement;
  let storage: Storage;

  beforeEach(() => {
    window.localStorage.clear();
    storage = window.localStorage;
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
    window.localStorage.clear();
  });

  it('writes the ignored word to storage', () => {
    const list = new IgnoreList();
    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });

    insert(editor, 'g/ram[r');
    editor.openControlAt(2);
    clickAction(editor, 'ignore');

    // The application persists the list whenever it changes.
    saveIgnoreList(list, storage);

    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify(['g/ram[r']));

    editor.destroy();
  });

  it('skips the word in a later session', () => {
    // A previous session left the word on the list.
    const previous = new IgnoreList();
    previous.add('g/ram[r');
    saveIgnoreList(previous, storage);

    // A new session loads it.
    const list = loadIgnoreList(storage);
    expect(list.has('g/ram[r')).toBe(true);

    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });
    typeWord(editor, 'g/ram[r');

    expect(editor.getText()).toBe('g/ram[r ');
    expect(editor.spans.size).toBe(0);

    editor.destroy();
  });

  it('still converts other words in the later session', () => {
    const previous = new IgnoreList();
    previous.add('g/ram[r');
    saveIgnoreList(previous, storage);

    const list = loadIgnoreList(storage);
    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });

    typeWord(editor, 'In/q/rji*');
    expect(editor.getText()).toBe('ইন্দ্রজিৎ ');

    editor.destroy();
  });

  it('matches the stored word case-insensitively in a later session', () => {
    const previous = new IgnoreList();
    previous.add('G/RAM[R');
    saveIgnoreList(previous, storage);

    const list = loadIgnoreList(storage);
    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });

    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('g/ram[r ');

    editor.destroy();
  });

  it('survives a corrupt stored list', () => {
    storage.setItem(IGNORE_LIST_KEY, 'not json');

    const list = loadIgnoreList(storage);
    expect(list.size).toBe(0);

    // The editor still starts and still works.
    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });
    typeWord(editor, 'g/ram[r');
    expect(editor.getText()).toBe('গ্রামের ');

    editor.destroy();
  });

  it('un-ignoring a word removes it from storage on the next save', () => {
    const previous = new IgnoreList();
    previous.add('g/ram[r');
    saveIgnoreList(previous, storage);

    const list = loadIgnoreList(storage);
    const editor = createEditor(parent, { lists, mode: 'auto', ignoreList: list });

    insert(editor, 'g/ram[r');
    editor.openControlAt(2);
    clickAction(editor, 'unignore');
    saveIgnoreList(list, storage);

    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify([]));

    editor.destroy();
  });
});
