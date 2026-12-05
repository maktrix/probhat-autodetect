/**
 * The formatting model.
 *
 * Pure, so it is tested without a DOM. What matters here:
 *
 *   - **Block ranges are line-aligned.** A heading is a property of a whole
 *     line, so setting one on a selection that starts mid-line covers the
 *     line whole.
 *
 *   - **Inline ranges cover characters.** Applying bold twice leaves one
 *     bold range, not two; clearing it from the middle of a bold run splits
 *     the run in two rather than leaving a hole.
 *
 *   - **A format covers a selection only when it covers it whole.** A
 *     half-bold selection is a *mixed* selection, and is reported as not
 *     bold — so that the toolbar shows the button as inactive and a click
 *     makes the whole selection bold instead of toggling the half off.
 *
 *   - **Ranges follow the text.** An edit before a range shifts it; an edit
 *     inside it trims it; an edit that deletes it removes it.
 */

import { describe, it, expect } from 'vitest';

import {
  FormatStore,
  documentLines,
  emptyFormats,
  lineAlignedRange,
  lineEndAt,
  lineStartAt,
  shouldApplyInline,
} from '../src/editor/formatting';

describe('lineAlignedRange', () => {
  it('widens a selection to the lines it touches', () => {
    const text = 'First line\nSecond line\nThird line';
    // A selection from the middle of the first line to the middle of the
    // second covers both lines whole: "First line" is 0..10, the newline
    // is at 10, and "Second line" runs 11..22.
    const range = lineAlignedRange(text, 4, 18);
    expect(range).toEqual({ from: 0, to: 22 });
  });

  it('returns null for an empty selection', () => {
    expect(lineAlignedRange('some text', 4, 4)).toBeNull();
  });

  it('excludes the newline that ends the line', () => {
    const text = 'One\nTwo';
    expect(lineAlignedRange(text, 0, 3)).toEqual({ from: 0, to: 3 });
  });

  it('clamps a selection that runs past the end of the document', () => {
    const text = 'Short';
    const range = lineAlignedRange(text, 0, 500);
    expect(range).toEqual({ from: 0, to: 5 });
  });

  it('covers the whole document when the selection spans it', () => {
    const text = 'One\nTwo\nThree';
    const range = lineAlignedRange(text, 1, text.length - 1);
    expect(range).toEqual({ from: 0, to: 13 });
  });
});

describe('lineStartAt and lineEndAt', () => {
  const text = 'Alpha\nBeta\nGamma';

  it('finds the start of the line holding a position', () => {
    expect(lineStartAt(text, 8)).toBe(6);
    expect(lineStartAt(text, 0)).toBe(0);
  });

  it('finds the end of the line holding a position', () => {
    // "Alpha" is 0..5, "Beta" is 6..10, "Gamma" is 11..16.
    expect(lineEndAt(text, 8)).toBe(10);
    expect(lineEndAt(text, 12)).toBe(16);
  });

  it('treats the end of the document as the end of the last line', () => {
    expect(lineEndAt(text, text.length)).toBe(text.length);
  });
});

describe('documentLines', () => {
  it('lists every line as a line-aligned range', () => {
    expect(documentLines('One\nTwo\nThree')).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
      { from: 8, to: 13 },
    ]);
  });

  it('counts a trailing newline as an empty last line', () => {
    expect(documentLines('One\n')).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 4 },
    ]);
  });
});

describe('FormatStore: blocks', () => {
  it('starts empty', () => {
    const store = new FormatStore();
    expect(store.size).toBe(0);
    expect(store.blockAt(0)).toBe('paragraph');
  });

  it('records a block format over a range', () => {
    const store = new FormatStore();
    store.setBlock(0, 10, 'h1');
    expect(store.blockAt(0)).toBe('h1');
    expect(store.blockAt(9)).toBe('h1');
    expect(store.blockAt(10)).toBe('paragraph');
  });

  it('removes the range rather than storing a paragraph', () => {
    const store = new FormatStore();
    store.setBlock(0, 10, 'h1');
    store.setBlock(0, 10, 'paragraph');
    expect(store.blockRanges).toHaveLength(0);
    expect(store.blockAt(0)).toBe('paragraph');
  });

  it('replaces an overlapping block range', () => {
    const store = new FormatStore();
    store.setBlock(0, 10, 'h1');
    store.setBlock(0, 10, 'quote');
    expect(store.blockRanges).toHaveLength(1);
    expect(store.blockAt(0)).toBe('quote');
  });

  it('keeps a block range that does not overlap', () => {
    const store = new FormatStore();
    store.setBlock(0, 5, 'h1');
    store.setBlock(20, 25, 'h2');
    expect(store.blockRanges).toHaveLength(2);
  });

  it('ignores an empty range', () => {
    const store = new FormatStore();
    store.setBlock(5, 5, 'h1');
    expect(store.size).toBe(0);
  });
});

describe('FormatStore: inlines', () => {
  it('records an inline format over a range', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    expect(store.hasInlineAt(0, 'bold')).toBe(true);
    expect(store.hasInlineAt(5, 'bold')).toBe(false);
    expect(store.hasInlineAt(0, 'italic')).toBe(false);
  });

  it('replaces an overlapping range of the same format', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    store.setInline(3, 8, 'bold');
    expect(store.inlineRanges).toHaveLength(1);
    expect(store.inlineRanges[0]).toEqual({ from: 3, to: 8, format: 'bold' });
  });

  it('keeps ranges of different formats apart', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    store.setInline(0, 5, 'italic');
    expect(store.inlineRanges).toHaveLength(2);
  });

  it('clears a format that covers the range', () => {
    const store = new FormatStore();
    store.setInline(0, 10, 'bold');
    store.clearInline(2, 5, 'bold');
    expect(store.inlineRanges).toEqual([
      { from: 0, to: 2, format: 'bold' },
      { from: 5, to: 10, format: 'bold' },
    ]);
  });

  it('clears a format that covers the whole range', () => {
    const store = new FormatStore();
    store.setInline(0, 10, 'bold');
    store.clearInline(0, 10, 'bold');
    expect(store.inlineRanges).toHaveLength(0);
  });

  it('leaves a format of a different kind alone', () => {
    const store = new FormatStore();
    store.setInline(0, 10, 'bold');
    store.clearInline(0, 10, 'italic');
    expect(store.inlineRanges).toHaveLength(1);
  });
});

describe('FormatStore: coversInline', () => {
  it('reports a format that covers the whole range', () => {
    const store = new FormatStore();
    store.setInline(0, 10, 'bold');
    expect(store.coversInline(2, 8, 'bold')).toBe(true);
  });

  it('reports a partly-covered format as not applied', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    expect(store.coversInline(0, 10, 'bold')).toBe(false);
  });

  it('reports an empty range as not applied', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    expect(store.coversInline(3, 3, 'bold')).toBe(false);
  });
});

describe('shouldApplyInline', () => {
  it('applies a format that is not there', () => {
    expect(shouldApplyInline(emptyFormats(), 0, 5, 'bold')).toBe(true);
  });

  it('removes a format that covers the range', () => {
    const formats = { blocks: [], inlines: [{ from: 0, to: 10, format: 'bold' as const }] };
    expect(shouldApplyInline(formats, 0, 10, 'bold')).toBe(false);
  });

  it('applies the format when the selection is only partly covered', () => {
    const formats = { blocks: [], inlines: [{ from: 0, to: 5, format: 'bold' as const }] };
    expect(shouldApplyInline(formats, 0, 10, 'bold')).toBe(true);
  });
});

describe('FormatStore: following the text', () => {
  it('shifts a range when text is inserted before it', () => {
    const store = new FormatStore();
    store.setInline(10, 20, 'bold');
    store.applyChange({ from: 0, removed: 0, inserted: 5 });
    expect(store.inlineRanges[0]).toEqual({ from: 15, to: 25, format: 'bold' });
  });

  it('trims a range when text is inserted inside it', () => {
    const store = new FormatStore();
    store.setInline(10, 20, 'bold');
    store.applyChange({ from: 15, removed: 0, inserted: 3 });
    expect(store.inlineRanges[0]).toEqual({ from: 10, to: 23, format: 'bold' });
  });

  it('drops a range whose whole text was deleted', () => {
    const store = new FormatStore();
    store.setInline(10, 20, 'bold');
    store.applyChange({ from: 10, removed: 10, inserted: 0 });
    expect(store.inlineRanges).toHaveLength(0);
  });

  it('shifts a block range when text is inserted before it', () => {
    const store = new FormatStore();
    store.setBlock(10, 20, 'h1');
    store.applyChange({ from: 0, removed: 0, inserted: 4 });
    expect(store.blockRanges[0]).toEqual({ from: 14, to: 24, format: 'h1' });
  });
});

describe('FormatStore: snapshots', () => {
  it('hands out a copy, so the caller cannot mutate the store', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');

    const snapshot = store.snapshot();
    snapshot.inlines[0]!.from = 999;

    expect(store.inlineRanges[0]!.from).toBe(0);
  });

  it('replaces every range at once', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    store.replace({ blocks: [{ from: 0, to: 3, format: 'h2' }], inlines: [] });

    expect(store.inlineRanges).toHaveLength(0);
    expect(store.blockAt(0)).toBe('h2');
  });

  it('clears every range', () => {
    const store = new FormatStore();
    store.setInline(0, 5, 'bold');
    store.setBlock(0, 5, 'h1');
    store.clear();
    expect(store.size).toBe(0);
  });
});
