/**
 * Converted-span bookkeeping.
 *
 * The rule this module enforces: once a span is converted, it is never
 * re-evaluated and never mutated by the auto-converter. The offsets are
 * mapped through document changes, not recomputed by re-scanning.
 */

import { describe, it, expect } from 'vitest';

import { SpanStore } from '../src/editor/spans';

describe('SpanStore', () => {
  it('starts empty', () => {
    const store = new SpanStore();
    expect(store.size).toBe(0);
    expect(store.all).toEqual([]);
  });

  it('records a conversion', () => {
    const store = new SpanStore();
    store.record(0, 3, 'ami', 'আমি');
    expect(store.size).toBe(1);
    expect(store.all[0]).toEqual({ from: 0, to: 3, latin: 'ami', bengali: 'আমি' });
  });

  it('keeps the spans in document order', () => {
    const store = new SpanStore();
    store.record(10, 13, 'ami', 'আমি');
    store.record(0, 3, 'tom', 'টম');
    expect(store.all.map((s) => s.from)).toEqual([0, 10]);
  });

  it('detects an overlap', () => {
    const store = new SpanStore();
    store.record(0, 5, 'hello', 'হ্যালো');
    expect(store.overlaps(0, 5)).toBe(true);
    expect(store.overlaps(3, 8)).toBe(true);
    expect(store.overlaps(5, 8)).toBe(false);
    expect(store.overlaps(8, 10)).toBe(false);
  });

  it('does not report an overlap for an empty range', () => {
    const store = new SpanStore();
    store.record(0, 5, 'hello', 'হ্যালো');
    expect(store.overlaps(2, 2)).toBe(false);
  });

  it('finds the span at a position', () => {
    const store = new SpanStore();
    store.record(2, 5, 'ami', 'আমি');
    expect(store.spanAt(3)?.latin).toBe('ami');
    expect(store.spanAt(5)).toBeUndefined();
  });

  it('removes the span at a position', () => {
    const store = new SpanStore();
    store.record(2, 5, 'ami', 'আমি');
    expect(store.removeAt(3)?.latin).toBe('ami');
    expect(store.size).toBe(0);
    expect(store.removeAt(3)).toBeUndefined();
  });

  it('removes every overlapping span', () => {
    const store = new SpanStore();
    store.record(0, 5, 'hello', 'হ্যালো');
    store.record(10, 13, 'ami', 'আমি');
    store.removeOverlapping(3, 11);
    expect(store.size).toBe(0);
  });

  it('clears every span', () => {
    const store = new SpanStore();
    store.record(0, 3, 'ami', 'আমি');
    store.clear();
    expect(store.size).toBe(0);
  });

  describe('applyChange', () => {
    it('shifts a span after the change', () => {
      const store = new SpanStore();
      store.record(10, 13, 'ami', 'আমি');
      // Two characters inserted at offset 0.
      store.applyChange({ from: 0, removed: 0, inserted: 2 });
      expect(store.all[0]).toMatchObject({ from: 12, to: 15 });
    });

    it('shifts a span after a deletion', () => {
      const store = new SpanStore();
      store.record(10, 13, 'ami', 'আমি');
      store.applyChange({ from: 0, removed: 3, inserted: 0 });
      expect(store.all[0]).toMatchObject({ from: 7, to: 10 });
    });

    it('leaves a span before the change alone', () => {
      const store = new SpanStore();
      store.record(0, 3, 'ami', 'আমি');
      store.applyChange({ from: 10, removed: 0, inserted: 5 });
      expect(store.all[0]).toMatchObject({ from: 0, to: 3 });
    });

    it('drops a span whose whole range was deleted', () => {
      const store = new SpanStore();
      store.record(2, 5, 'ami', 'আমি');
      store.applyChange({ from: 2, removed: 3, inserted: 0 });
      expect(store.size).toBe(0);
    });

    it('drops a span the user overwrote', () => {
      // The user selected the converted Bengali and typed over it.
      const store = new SpanStore();
      store.record(0, 3, 'ami', 'আমি');
      store.applyChange({ from: 0, removed: 3, inserted: 2 });
      expect(store.size).toBe(0);
    });

    it('moves a span when text is typed at its start', () => {
      // The new character precedes the converted text, so the span moves
      // right rather than absorbing it.
      const store = new SpanStore();
      store.record(2, 5, 'ami', 'আমি');
      store.applyChange({ from: 2, removed: 0, inserted: 1 });
      expect(store.all[0]).toMatchObject({ from: 3, to: 6 });
    });

    it('extends a span when text is typed inside it', () => {
      const store = new SpanStore();
      store.record(2, 5, 'ami', 'আমি');
      store.applyChange({ from: 4, removed: 0, inserted: 1 });
      expect(store.all[0]).toMatchObject({ from: 2, to: 6 });
    });

    it('leaves a span alone when text is typed at its end', () => {
      // The new character follows the converted text.
      const store = new SpanStore();
      store.record(2, 5, 'ami', 'আমি');
      store.applyChange({ from: 5, removed: 0, inserted: 1 });
      expect(store.all[0]).toMatchObject({ from: 2, to: 5 });
    });

    it('maps every span through a change in the middle', () => {
      const store = new SpanStore();
      store.record(0, 3, 'ami', 'আমি');
      store.record(10, 13, 'tom', 'টম');
      store.applyChange({ from: 5, removed: 0, inserted: 4 });
      expect(store.all.map((s) => [s.from, s.to])).toEqual([
        [0, 3],
        [14, 17],
      ]);
    });

    it('survives a sequence of changes', () => {
      const store = new SpanStore();
      store.record(0, 3, 'ami', 'আমি');
      // Four characters typed at the span's end: the span does not move.
      store.applyChange({ from: 3, removed: 0, inserted: 4 });
      // Two characters typed at the span's start: the span moves right.
      store.applyChange({ from: 0, removed: 0, inserted: 2 });
      expect(store.all[0]).toMatchObject({ from: 2, to: 5 });
      // One character deleted at the span's start: the span keeps its start.
      store.applyChange({ from: 2, removed: 1, inserted: 0 });
      expect(store.all[0]).toMatchObject({ from: 2, to: 4 });
    });
  });
});
