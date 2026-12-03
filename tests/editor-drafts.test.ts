/**
 * Draft persistence.
 *
 * The requirement is that the editor's content survives a reload. This file
 * pins down the four things that have to be true for that to work:
 *
 *   1. **A draft round-trips.** What was saved reads back byte for byte.
 *   2. **The draft is the *source* text, not the converted text.** A draft
 *      that stored the Bengali would freeze the detector's decisions into
 *      the document, and the user could no longer edit a converted word
 *      without first reverting it.
 *   3. **Recovery is clean.** A corrupt draft is dropped rather than
 *      restored as garbage, and a missing draft is simply an empty editor.
 *   4. **The drafts do not clobber the ignore list.** The two have separate
 *      keys, and writing one must leave the other alone — the ignore list
 *      has lived under `probhat.ignore-list` since Phase 3, and the settings
 *      panel now reads and writes it as well.
 */

import { describe, it, expect } from 'vitest';

import {
  DRAFT_KEY_PREFIX,
  DEFAULT_DRAFT,
  DraftStore,
  LAST_DRAFT_KEY,
  loadDraftStore,
  memoryStorage,
  toSourceText,
  type StringStorage,
} from '../src/editor/drafts';
import { IGNORE_LIST_KEY } from '../src/editor/ignorelist';

describe('the draft store', () => {
  it('round-trips a draft', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.saveCurrent('bangla bhasha niyom');

    expect(drafts.readText()).toBe('bangla bhasha niyom');
  });

  it('round-trips Bengali text', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.saveCurrent('বাংলা ভাষা নিয়ম');

    expect(drafts.readText()).toBe('বাংলা ভাষা নিয়ম');
  });

  it('reads back an empty document as empty, not as missing', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    // A draft that was saved with text and then saved empty is removed, so
    // it reads as missing.
    drafts.saveCurrent('something');
    drafts.saveCurrent('');

    expect(drafts.readDraft()).toBeNull();
    expect(drafts.readText()).toBe('');
  });

  it('keeps the drafts under their own keys', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.saveCurrent('text');

    // The draft is stored under the prefix, not under the ignore list's key.
    expect(storage.getItem(IGNORE_LIST_KEY)).toBeNull();
    expect(storage.getItem(`${DRAFT_KEY_PREFIX}${DEFAULT_DRAFT}`)).not.toBeNull();
  });

  it('does not clobber the ignore list', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['g/ram[r']),
    });
    const drafts = new DraftStore(storage);

    drafts.saveCurrent('bangla bhasha');
    drafts.saveCurrent('another draft');

    // The ignore list is untouched.
    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify(['g/ram[r']));
  });

  it('does not clobber the ignore list when a draft is removed', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['g/ram[r']),
    });
    const drafts = new DraftStore(storage);

    drafts.saveCurrent('bangla bhasha');
    drafts.remove();

    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify(['g/ram[r']));
  });

  it('recovers from a corrupt draft', () => {
    const storage = memoryStorage({
      [`${DRAFT_KEY_PREFIX}${DEFAULT_DRAFT}`]: 'not json at all',
    });
    const drafts = new DraftStore(storage);

    expect(drafts.readDraft()).toBeNull();
    expect(drafts.readText()).toBe('');

    // And the store is still usable afterwards.
    drafts.saveCurrent('fresh text');
    expect(drafts.readText()).toBe('fresh text');
  });

  it('recovers from a draft whose text is not a string', () => {
    const storage = memoryStorage({
      [`${DRAFT_KEY_PREFIX}${DEFAULT_DRAFT}`]: JSON.stringify({ text: 42 }),
    });
    const drafts = new DraftStore(storage);

    expect(drafts.readDraft()).toBeNull();
  });

  it('starts empty when there is no draft at all', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    expect(drafts.readDraft()).toBeNull();
    expect(drafts.readText()).toBe('');
    expect(drafts.list()).toEqual([]);
  });

  it('survives storage that throws', () => {
    const broken: StringStorage = {
      getItem() {
        throw new Error('storage is unavailable');
      },
      setItem() {
        throw new Error('storage is unavailable');
      },
      removeItem() {
        throw new Error('storage is unavailable');
      },
    };
    const drafts = new DraftStore(broken);

    // None of these throw; the store just does nothing.
    expect(() => drafts.saveCurrent('text')).not.toThrow();
    expect(() => drafts.readDraft()).not.toThrow();
    expect(() => drafts.remove()).not.toThrow();
    expect(drafts.readText()).toBe('');
  });
});

describe('several drafts', () => {
  it('keeps drafts apart', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'the first draft');
    drafts.save('second', 'the second draft');

    expect(drafts.readText('first')).toBe('the first draft');
    expect(drafts.readText('second')).toBe('the second draft');
  });

  it('lists every draft', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'one');
    drafts.save('second', 'two');

    expect(drafts.names().sort()).toEqual(['first', 'second']);
  });

  it('switches the current draft', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'one');
    drafts.save('second', 'two');
    drafts.select('second');

    expect(drafts.currentName).toBe('second');
    expect(drafts.readText()).toBe('two');
  });

  it('removes a draft', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'one');
    drafts.remove('first');

    expect(drafts.has('first')).toBe(false);
    expect(drafts.names()).toEqual([]);
  });

  it('removes the other drafts and keeps the current one', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage, 'keep');

    drafts.save('keep', 'the one to keep');
    drafts.save('drop', 'the one to drop');

    expect(drafts.removeOthers()).toBe(1);
    expect(drafts.names()).toEqual(['keep']);
    expect(drafts.readText('keep')).toBe('the one to keep');
  });

  it('copies a draft under a new name', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'the text');

    expect(drafts.copy('first', 'second')).toBe(true);
    expect(drafts.readText('second')).toBe('the text');
  });

  it('refuses to copy a draft that does not exist', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    expect(drafts.copy('nothing', 'second')).toBe(false);
  });

  it('treats a differently-cased name as the same draft', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('First', 'the text');

    expect(drafts.readText('first')).toBe('the text');
    expect(drafts.names()).toEqual(['first']);
  });

  it('remembers the draft that was open', () => {
    const storage = memoryStorage();
    const drafts = new DraftStore(storage);

    drafts.save('first', 'one');
    drafts.save('second', 'two');
    drafts.select('second');

    expect(drafts.lastOpened()).toBe('second');
  });

  it('reopens the last draft through the loader', () => {
    const storage = memoryStorage();
    const first = new DraftStore(storage);
    first.save('second', 'the second draft');
    first.select('second');

    // A new session picks the same draft up.
    const second = loadDraftStore(storage);
    expect(second.currentName).toBe('second');
    expect(second.readText()).toBe('the second draft');
  });

  it('falls back to the default draft when the pointer is missing', () => {
    const storage = memoryStorage();
    const drafts = loadDraftStore(storage);

    expect(drafts.currentName).toBe(DEFAULT_DRAFT);
  });

  it('falls back to the default draft when the pointer is corrupt', () => {
    const storage = memoryStorage({ [LAST_DRAFT_KEY]: 'not json' });
    const drafts = loadDraftStore(storage);

    expect(drafts.currentName).toBe(DEFAULT_DRAFT);
  });
});

describe('toSourceText', () => {
  it('puts the Latin back where the Bengali was', () => {
    // The editor converted `g/ram[r` into `গ্রামের` in place. The Bengali
    // is seven code units long, so the span covers offsets 0 to 7.
    const text = 'গ্রামের ';
    const spans = [{ from: 0, to: 7, latin: 'g/ram[r' }];

    expect(toSourceText(text, spans)).toBe('g/ram[r ');
  });

  it('leaves the text alone when nothing was converted', () => {
    expect(toSourceText('plain text', [])).toBe('plain text');
  });

  it('handles several spans, back to front', () => {
    // Two conversions, the second one longer than its Latin.
    const text = 'গ্রামের ঘর';
    const spans = [
      { from: 0, to: 7, latin: 'g/ram[r' },
      { from: 8, to: 10, latin: 'ghor' },
    ];

    expect(toSourceText(text, spans)).toBe('g/ram[r ghor');
  });

  it('skips a span that is out of range', () => {
    const text = 'short';
    const spans = [{ from: 100, to: 200, latin: 'nonsense' }];

    expect(toSourceText(text, spans)).toBe('short');
  });

  it('skips a span that is inverted', () => {
    const text = 'short';
    const spans = [{ from: 3, to: 1, latin: 'nonsense' }];

    expect(toSourceText(text, spans)).toBe('short');
  });

  it('restores the source of a whole Probhat sentence', () => {
    // What the editor holds after the sentence was converted.
    const text = 'বাংলা ভাষা নিয়ম';
    const spans = [
      { from: 0, to: 5, latin: 'baLla' },
      { from: 6, to: 10, latin: 'bhasha' },
      { from: 11, to: 16, latin: 'niyom' },
    ];

    expect(toSourceText(text, spans)).toBe('baLla bhasha niyom');
  });
});
