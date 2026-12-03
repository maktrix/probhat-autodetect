/**
 * The ignore list: words the user never wants converted.
 *
 * The list is the user's override of the detector. Two things matter: that a
 * word on the list is skipped before the detector is consulted, and that the
 * list survives a page reload.
 */

import { describe, it, expect } from 'vitest';

import {
  IGNORE_LIST_KEY,
  IgnoreList,
  loadIgnoreList,
  memoryStorage,
  saveIgnoreList,
} from '../src/editor/ignorelist';

describe('IgnoreList', () => {
  it('starts empty', () => {
    const list = new IgnoreList();
    expect(list.size).toBe(0);
    expect(list.all).toEqual([]);
  });

  it('adds a word', () => {
    const list = new IgnoreList();
    expect(list.add('g/ram[r')).toBe(true);
    expect(list.has('g/ram[r')).toBe(true);
    expect(list.size).toBe(1);
  });

  it('stores the word as it was typed', () => {
    const list = new IgnoreList();
    list.add('g/ram[r');
    expect(list.all).toEqual(['g/ram[r']);
  });

  it('matches case-insensitively', () => {
    const list = new IgnoreList();
    list.add('Bangla');
    expect(list.has('bangla')).toBe(true);
    expect(list.has('BANGLA')).toBe(true);
  });

  it('keeps the first spelling when the same word is added twice', () => {
    const list = new IgnoreList();
    list.add('Bangla');
    expect(list.add('bangla')).toBe(false);
    expect(list.all).toEqual(['Bangla']);
    expect(list.size).toBe(1);
  });

  it('ignores surrounding whitespace', () => {
    const list = new IgnoreList();
    list.add('  na  ');
    expect(list.has('na')).toBe(true);
  });

  it('removes a word', () => {
    const list = new IgnoreList();
    list.add('na');
    expect(list.remove('na')).toBe(true);
    expect(list.has('na')).toBe(false);
    expect(list.size).toBe(0);
  });

  it('reports when removing a word that is not there', () => {
    const list = new IgnoreList();
    expect(list.remove('na')).toBe(false);
  });

  it('toggles a word on and off', () => {
    const list = new IgnoreList();
    expect(list.toggle('na')).toBe(true);
    expect(list.has('na')).toBe(true);
    expect(list.toggle('na')).toBe(false);
    expect(list.has('na')).toBe(false);
  });

  it('refuses to add an empty word', () => {
    const list = new IgnoreList();
    expect(list.add('')).toBe(false);
    expect(list.add('   ')).toBe(false);
    expect(list.size).toBe(0);
  });

  it('clears every word', () => {
    const list = new IgnoreList();
    list.add('a');
    list.add('b');
    list.clear();
    expect(list.size).toBe(0);
  });

  it('loads a list, dropping duplicates and non-strings', () => {
    const list = new IgnoreList();
    list.load(['na', 'NA', 'to', 42 as unknown as string]);
    expect(list.size).toBe(2);
    expect(list.has('na')).toBe(true);
    expect(list.has('to')).toBe(true);
  });
});

describe('loadIgnoreList', () => {
  it('loads a saved list', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['na', 'to']),
    });

    const list = loadIgnoreList(storage);
    expect(list.size).toBe(2);
    expect(list.has('na')).toBe(true);
  });

  it('returns an empty list when nothing is saved', () => {
    const list = loadIgnoreList(memoryStorage());
    expect(list.size).toBe(0);
  });

  it('returns an empty list when the saved value is corrupt', () => {
    const storage = memoryStorage({ [IGNORE_LIST_KEY]: 'not json at all' });
    const list = loadIgnoreList(storage);
    expect(list.size).toBe(0);
  });

  it('returns an empty list when the saved value is not an array', () => {
    const storage = memoryStorage({ [IGNORE_LIST_KEY]: JSON.stringify({ na: true }) });
    const list = loadIgnoreList(storage);
    expect(list.size).toBe(0);
  });

  it('drops non-string entries', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['na', 42, null, 'to']),
    });
    const list = loadIgnoreList(storage);
    expect(list.size).toBe(2);
  });

  it('survives a storage that throws', () => {
    // Storage can throw when it is unavailable — private mode, a disabled
    // cookie policy. The editor must still start.
    const broken = {
      getItem: () => {
        throw new Error('storage disabled');
      },
      setItem: () => {},
      removeItem: () => {},
    };

    const list = loadIgnoreList(broken);
    expect(list.size).toBe(0);
  });
});

describe('saveIgnoreList', () => {
  it('round-trips through storage', () => {
    const storage = memoryStorage();

    const list = new IgnoreList();
    list.add('g/ram[r');
    list.add('na');
    saveIgnoreList(list, storage);

    const reloaded = loadIgnoreList(storage);
    expect(reloaded.size).toBe(2);
    expect(reloaded.has('g/ram[r')).toBe(true);
    expect(reloaded.has('na')).toBe(true);
  });

  it('writes under the expected key', () => {
    const storage = memoryStorage();
    const list = new IgnoreList();
    list.add('na');
    saveIgnoreList(list, storage);

    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify(['na']));
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded');
      },
      removeItem: () => {},
    };

    const list = new IgnoreList();
    list.add('na');

    // The save fails, but the in-memory list still works.
    expect(() => saveIgnoreList(list, broken)).not.toThrow();
    expect(list.has('na')).toBe(true);
  });
});
