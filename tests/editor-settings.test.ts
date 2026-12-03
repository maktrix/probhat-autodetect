/**
 * Settings: the never-convert list and the detector's thresholds.
 *
 * The settings are stored as one JSON document, so they can be exported and
 * imported as a file. The four things that have to hold:
 *
 *   1. **A settings file round-trips.** What was exported reads back the same.
 *   2. **The thresholds are clamped.** A value outside the detector's range
 *      is brought back into it, so a hand-edited file cannot make the
 *      detector nonsense.
 *   3. **A file from a newer version is refused**, rather than half-applied.
 *      And a file that omits a field leaves that field alone.
 *   4. **The settings and the ignore list do not clobber each other.** The
 *      list has lived under `probhat.ignore-list` since Phase 3; the
 *      settings document is a separate key, and writing one must leave the
 *      other alone.
 */

import { describe, it, expect } from 'vitest';

import {
  SETTINGS_KEY,
  SETTINGS_VERSION,
  SettingsStore,
  TUNING_BOUNDS,
  defaultSettings,
  loadSettings,
} from '../src/editor/settings';
import { IGNORE_LIST_KEY, memoryStorage } from '../src/editor/ignorelist';

describe('the detector tuning', () => {
  it('starts at the defaults', () => {
    const store = new SettingsStore(memoryStorage());

    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });

  it('holds the changed values', () => {
    const store = new SettingsStore(memoryStorage());

    store.setTuning({ contextRadius: 7, minConfidence: 0.3 });

    expect(store.getTuning().contextRadius).toBe(7);
    expect(store.getTuning().minConfidence).toBe(0.3);
  });

  it('leaves the untouched values alone', () => {
    const store = new SettingsStore(memoryStorage());
    const before = store.getTuning();

    store.setTuning({ contextRadius: 9 });

    expect(store.getTuning().contextDecay).toBe(before.contextDecay);
    expect(store.getTuning().contextDensityThreshold).toBe(
      before.contextDensityThreshold,
    );
  });

  it('clamps a value above the range', () => {
    const store = new SettingsStore(memoryStorage());

    store.setTuning({ contextRadius: 999 });

    expect(store.getTuning().contextRadius).toBe(TUNING_BOUNDS.contextRadius.max);
  });

  it('clamps a value below the range', () => {
    const store = new SettingsStore(memoryStorage());

    store.setTuning({ contextDecay: -5 });

    expect(store.getTuning().contextDecay).toBe(TUNING_BOUNDS.contextDecay.min);
  });

  it('clamps a value that is not a number', () => {
    const store = new SettingsStore(memoryStorage());

    store.setTuning({ minConfidence: Number.NaN });

    expect(store.getTuning().minConfidence).toBe(TUNING_BOUNDS.minConfidence.min);
  });

  it('hands back a copy, so the caller cannot edit it in place', () => {
    const store = new SettingsStore(memoryStorage());

    const tuning = store.getTuning();
    tuning.contextRadius = 99;

    expect(store.getTuning().contextRadius).not.toBe(99);
  });

  it('puts the tuning back to the defaults', () => {
    const store = new SettingsStore(memoryStorage());
    store.setTuning({ contextRadius: 9, minConfidence: 0.5 });

    store.resetTuning();

    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });
});

describe('the never-convert list', () => {
  it('is reachable through the settings store', () => {
    const store = new SettingsStore(memoryStorage());

    store.ignoreList.add('g/ram[r');

    expect(store.ignoreList.has('g/ram[r')).toBe(true);
  });

  it('is loaded from its own key', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['g/ram[r']),
    });

    const store = new SettingsStore(storage);

    expect(store.ignoreList.all).toEqual(['g/ram[r']);
  });

  it('is cleared by a full reset', () => {
    const store = new SettingsStore(memoryStorage());
    store.ignoreList.add('g/ram[r');
    store.setTuning({ contextRadius: 9 });

    store.reset();

    expect(store.ignoreList.size).toBe(0);
    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });
});

describe('the settings document', () => {
  it('carries the version, the tuning and the list', () => {
    const store = new SettingsStore(memoryStorage());
    store.ignoreList.add('g/ram[r');

    const document = store.toJSON();

    expect(document.version).toBe(SETTINGS_VERSION);
    expect(document.tuning).toEqual(defaultSettings().tuning);
    expect(document.neverConvert).toEqual(['g/ram[r']);
  });

  it('round-trips through a JSON string', () => {
    const source = new SettingsStore(memoryStorage());
    source.setTuning({ contextRadius: 8, contextDecay: 0.5 });
    source.ignoreList.add('g/ram[r');

    const json = source.toJSONString();

    const target = new SettingsStore(memoryStorage());
    expect(target.importJSON(json)).toBe(true);

    expect(target.getTuning()).toEqual(source.getTuning());
    expect(target.ignoreList.all).toEqual(source.ignoreList.all);
  });

  it('round-trips through a JSON file that is not pretty-printed', () => {
    const source = new SettingsStore(memoryStorage());
    source.setTuning({ minConfidence: 0.25 });

    const json = source.toJSONString(false);

    const target = new SettingsStore(memoryStorage());
    expect(target.importJSON(json)).toBe(true);
    expect(target.getTuning().minConfidence).toBe(0.25);
  });

  it('refuses a file that is not JSON', () => {
    const store = new SettingsStore(memoryStorage());

    expect(store.importJSON('not json at all')).toBe(false);
  });

  it('refuses a file that is not an object', () => {
    const store = new SettingsStore(memoryStorage());

    expect(store.importJSON('42')).toBe(false);
    expect(store.importJSON('null')).toBe(false);
  });

  it('refuses a file from a newer version', () => {
    const store = new SettingsStore(memoryStorage());
    store.setTuning({ contextRadius: 9 });

    const newer = JSON.stringify({
      version: SETTINGS_VERSION + 1,
      tuning: { contextRadius: 1 },
    });

    expect(store.importJSON(newer)).toBe(false);
    // The current values survive the refusal.
    expect(store.getTuning().contextRadius).toBe(9);
  });

  it('leaves a field alone when the file omits it', () => {
    const store = new SettingsStore(memoryStorage());
    store.setTuning({ contextRadius: 8 });

    store.applyDocument({ version: SETTINGS_VERSION });

    expect(store.getTuning().contextRadius).toBe(8);
  });

  it('clamps the values a file carries', () => {
    const store = new SettingsStore(memoryStorage());

    store.applyDocument({
      version: SETTINGS_VERSION,
      tuning: { contextRadius: 9999, minConfidence: -1 },
    });

    expect(store.getTuning().contextRadius).toBe(TUNING_BOUNDS.contextRadius.max);
    expect(store.getTuning().minConfidence).toBe(TUNING_BOUNDS.minConfidence.min);
  });

  it('takes the list from the file', () => {
    const store = new SettingsStore(memoryStorage());

    store.applyDocument({
      version: SETTINGS_VERSION,
      neverConvert: ['g/ram[r', 'bangla'],
    });

    expect(store.ignoreList.all).toEqual(['g/ram[r', 'bangla']);
  });

  it('ignores the entries of a list that are not words', () => {
    const store = new SettingsStore(memoryStorage());

    store.applyDocument({
      version: SETTINGS_VERSION,
      neverConvert: ['g/ram[r', 42, null],
    });

    expect(store.ignoreList.all).toEqual(['g/ram[r']);
  });
});

describe('persistence', () => {
  it('writes the settings and the list to two separate keys', () => {
    const storage = memoryStorage();
    const store = new SettingsStore(storage);
    store.ignoreList.add('g/ram[r');

    store.save();

    expect(storage.getItem(SETTINGS_KEY)).not.toBeNull();
    expect(storage.getItem(IGNORE_LIST_KEY)).not.toBeNull();
    expect(storage.getItem(SETTINGS_KEY)).not.toBe(storage.getItem(IGNORE_LIST_KEY));
  });

  it('does not clobber the ignore list when the settings are saved', () => {
    const storage = memoryStorage({
      [IGNORE_LIST_KEY]: JSON.stringify(['g/ram[r']),
    });
    const store = new SettingsStore(storage);
    store.setTuning({ contextRadius: 8 });

    store.save();

    expect(storage.getItem(IGNORE_LIST_KEY)).toBe(JSON.stringify(['g/ram[r']));
  });

  it('does not clobber the settings when the ignore list is saved', () => {
    const storage = memoryStorage();
    const store = new SettingsStore(storage);
    store.setTuning({ contextRadius: 8 });
    store.save();

    store.ignoreList.add('g/ram[r');
    store.save();

    const saved = JSON.parse(storage.getItem(SETTINGS_KEY)!);
    expect(saved.tuning.contextRadius).toBe(8);
  });

  it('reads the settings back on the next session', () => {
    const storage = memoryStorage();
    const first = new SettingsStore(storage);
    first.setTuning({ contextRadius: 8, contextDensityThreshold: 0.6 });
    first.ignoreList.add('g/ram[r');
    first.save();

    const second = loadSettings(storage);

    expect(second.getTuning().contextRadius).toBe(8);
    expect(second.getTuning().contextDensityThreshold).toBe(0.6);
    expect(second.ignoreList.all).toEqual(['g/ram[r']);
  });

  it('starts at the defaults when there is no document', () => {
    const store = loadSettings(memoryStorage());

    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });

  it('starts at the defaults when the document is corrupt', () => {
    const storage = memoryStorage({ [SETTINGS_KEY]: 'not json at all' });

    const store = loadSettings(storage);

    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });

  it('survives storage that throws', () => {
    const broken = {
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

    const store = new SettingsStore(broken);

    expect(() => store.save()).not.toThrow();
    expect(() => store.load()).not.toThrow();
    expect(store.getTuning()).toEqual(defaultSettings().tuning);
  });
});
