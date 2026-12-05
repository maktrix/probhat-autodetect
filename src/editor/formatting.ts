/**
 * Formatting: the shapes a document can be given, and the ranges they cover.
 *
 * Pure: no DOM, no network, no editor state. The store holds ranges and
 * text, and maps those ranges through document changes.
 *
 * ## Why formatting is state and not text
 *
 * The obvious way to mark up a plain-text editor is to put markers in the
 * text — `# ` for a heading, `**` for bold. That is what a markdown editor
 * does, and it is wrong here for two independent reasons:
 *
 *   - **The converter would trip over the markers.** `protected.ts` treats a
 *     line starting with `>` as a *protected region*, and a stray `"` opens
 *     a quoted region that can swallow the rest of the document. A `>`-based
 *     blockquote would therefore freeze every word inside the quote: they
 *     would never be converted to Bengali, ever.
 *
 *   - **The markers would have to be stripped and restored** around every
 *     draft save, every export, and every boundary keystroke. Each of those
 *     is a place for the markers and the real text to drift apart.
 *
 * So the document text stays flat, exactly as it is today, and the
 * formatting lives beside it in a store — the same arrangement the converted
 * spans already use.
 *
 * ## The two kinds of range
 *
 *   - **Block** formatting — heading, quote, list — is a property of a
 *     *line*. Its range is line-aligned: it runs from the start of a line
 *     to the end of that line, and never includes the newline itself.
 *
 *   - **Inline** formatting — bold, italic — is a property of a *run of
 *     characters*. Its range is a character range.
 *
 * The two are kept apart because they behave differently under editing: a
 * block range should grow and shrink with its line, while an inline range
 * should follow the characters it covers.
 */

/**
 * The block-level formats a paragraph can have.
 *
 * `paragraph` is the absence of a block format, so it is spelled out
 * explicitly: a line with no block range is a paragraph, and a line with a
 * `paragraph` block range is also a paragraph. Both spellings mean the same
 * thing, and the store never holds a `paragraph` range.
 */
export type BlockFormat = 'paragraph' | 'h1' | 'h2' | 'h3' | 'quote' | 'bullet' | 'number';

/**
 * The character-level formats a run of text can have.
 */
export type InlineFormat = 'bold' | 'italic';

/**
 * The block formats the toolbar offers, in the order it shows them.
 */
export const BLOCK_FORMATS: readonly BlockFormat[] = [
  'paragraph',
  'h1',
  'h2',
  'h3',
  'quote',
  'bullet',
  'number',
];

/**
 * The inline formats the toolbar offers, in the order it shows them.
 */
export const INLINE_FORMATS: readonly InlineFormat[] = ['bold', 'italic'];

/**
 * A range of text carrying a block format.
 *
 * The range is line-aligned: `from` is the offset of the first character of
 * the line and `to` the offset just past its last character. The newline
 * that ends the line is *not* included.
 */
export interface BlockRange {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** The format the lines in this range carry. */
  format: Exclude<BlockFormat, 'paragraph'>;
}

/**
 * A range of text carrying an inline format.
 */
export interface InlineRange {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** The format the characters in this range carry. */
  format: InlineFormat;
}

/**
 * Every format a document carries.
 *
 * This is the shape a draft stores and the shape the exporter reads.
 */
export interface DocumentFormats {
  /** The block-formatted line ranges. */
  blocks: BlockRange[];
  /** The inline-formatted character ranges. */
  inlines: InlineRange[];
}

/**
 * An empty set of formats.
 *
 * A fresh object every time, so that a caller cannot mutate the store's
 * copy by holding on to this one.
 */
export function emptyFormats(): DocumentFormats {
  return { blocks: [], inlines: [] };
}

/**
 * A change to the document.
 *
 * The same shape the converted-span store uses, so that one change can be
 * described once and used for both.
 */
export interface FormatChange {
  /** Where the change starts. */
  from: number;
  /** How many characters were removed. */
  removed: number;
  /** How many characters were inserted. */
  inserted: number;
}

/**
 * The store of formatting ranges.
 *
 * The store maps its offsets through document changes exactly as the
 * converted-span store does, because both describe the same document and
 * both must stay in step with it.
 */
export class FormatStore {
  /** The block-formatted line ranges, in document order. */
  private blocks: BlockRange[] = [];

  /** The inline-formatted character ranges, in document order. */
  private inlines: InlineRange[] = [];

  /**
   * The block ranges.
   */
  get blockRanges(): readonly BlockRange[] {
    return this.blocks;
  }

  /**
   * The inline ranges.
   */
  get inlineRanges(): readonly InlineRange[] {
    return this.inlines;
  }

  /**
   * How many ranges are recorded.
   */
  get size(): number {
    return this.blocks.length + this.inlines.length;
  }

  /**
   * Every format the document carries.
   */
  snapshot(): DocumentFormats {
    return {
      blocks: this.blocks.map((range) => ({ ...range })),
      inlines: this.inlines.map((range) => ({ ...range })),
    };
  }

  /**
   * Replace every range with the given ones.
   *
   * Used when a draft is restored, and when the editor is cleared.
   *
   * @param formats The ranges to hold.
   */
  replace(formats: DocumentFormats): void {
    this.blocks = formats.blocks.map((range) => ({ ...range })).sort(byFrom);
    this.inlines = formats.inlines.map((range) => ({ ...range })).sort(byFrom);
  }

  /**
   * Forget every range.
   */
  clear(): void {
    this.blocks = [];
    this.inlines = [];
  }

  /**
   * The block format of the line at `position`.
   *
   * @param position The offset to look up.
   */
  blockAt(position: number): BlockFormat {
    const range = this.blocks.find((candidate) => position >= candidate.from && position < candidate.to);
    return range?.format ?? 'paragraph';
  }

  /**
   * Does the position sit inside an inline range of this format?
   *
   * @param position The offset to look up.
   * @param format The format to look for.
   */
  hasInlineAt(position: number, format: InlineFormat): boolean {
    return this.inlines.some(
      (range) =>
        range.format === format && position >= range.from && position < range.to,
    );
  }

  /**
   * The inline formats covering the whole of a range.
   *
   * A format applies to a range when the format's range covers it
   * completely — that is what "this selection is bold" means. A format that
   * covers only part of it is a *mixed* selection, and is reported as not
   * applied, so that the toolbar's bold button shows as inactive and a
   * click makes the whole selection bold rather than toggling it off.
   *
   * @param from The start of the range.
   * @param to The end of the range.
   * @param format The format to look for.
   */
  coversInline(from: number, to: number, format: InlineFormat): boolean {
    if (to <= from) return false;
    return this.inlines.some(
      (range) => range.format === format && range.from <= from && range.to >= to,
    );
  }

  /**
   * Set the block format of a set of lines.
   *
   * A `paragraph` format removes the block range for those lines instead
   * of storing one, so the store never holds a range that says nothing.
   *
   * @param from The start of the first line.
   * @param to The end of the last line.
   * @param format The format to set.
   */
  setBlock(from: number, to: number, format: Exclude<BlockFormat, 'paragraph'> | 'paragraph'): void {
    if (to <= from) return;

    // Drop any block range that overlaps the lines being set, then add the
    // new one — unless it is `paragraph`, which is the absence of a range.
    this.blocks = this.blocks.filter((range) => range.to <= from || range.from >= to);

    if (format !== 'paragraph') {
      this.blocks.push({ from, to, format });
      this.blocks.sort(byFrom);
    }
  }

  /**
   * Apply an inline format to a range of characters.
   *
   * @param from The start of the range.
   * @param to The end of the range.
   * @param format The format to apply.
   */
  setInline(from: number, to: number, format: InlineFormat): void {
    if (to <= from) return;

    // The new range replaces any overlapping range of the same format, so
    // that applying bold twice does not leave two bold ranges behind.
    this.inlines = this.inlines.filter(
      (range) => range.format !== format || range.to <= from || range.from >= to,
    );

    this.inlines.push({ from, to, format });
    this.inlines.sort(byFrom);
  }

  /**
   * Remove an inline format from a range of characters.
   *
   * A format range that covers the range completely is dropped. A format
   * range that covers only part of it is trimmed, and two halves may be
   * left behind.
   *
   * @param from The start of the range.
   * @param to The end of the range.
   * @param format The format to remove.
   */
  clearInline(from: number, to: number, format: InlineFormat): void {
    if (to <= from) return;

    const next: InlineRange[] = [];

    for (const range of this.inlines) {
      if (range.format !== format) {
        next.push(range);
        continue;
      }

      // The range is entirely outside the area being cleared.
      if (range.to <= from || range.from >= to) {
        next.push(range);
        continue;
      }

      // The range is entirely inside the area: it goes.
      if (range.from >= from && range.to <= to) continue;

      // The range straddles the start of the area: keep the part before it.
      if (range.from < from) {
        next.push({ ...range, to: from });
      }

      // The range straddles the end of the area: keep the part after it.
      if (range.to > to) {
        next.push({ ...range, from: to });
      }
    }

    this.inlines = next.sort(byFrom);
  }

  /**
   * Map every stored offset through a document change.
   *
   * The mapping is the same one the converted-span store uses: a change at
   * `from` that removes `removed` characters and inserts `inserted` shifts
   * every offset at or after `from` by `inserted - removed`, and an offset
   * inside the changed range collapses to the change's start.
   *
   * A block range whose whole line was deleted is dropped. An inline range
   * whose whole text was deleted is dropped too.
   *
   * @param change The change to apply.
   */
  applyChange(change: FormatChange): void {
    const { from, removed, inserted } = change;
    const delta = inserted - removed;
    const changedEnd = from + removed;

    this.blocks = this.blocks
      .map((range) => mapBlockRange(range, from, removed, inserted, delta, changedEnd))
      .filter((range): range is BlockRange => range !== null);

    this.inlines = this.inlines
      .map((range) => mapInlineRange(range, from, removed, inserted, delta, changedEnd))
      .filter((range): range is InlineRange => range !== null);
  }
}

/**
 * Map a block range through a change.
 *
 * A block range belongs to a *line*, not to the text that happens to sit on
 * that line. So a change that replaces the line's text leaves the heading
 * where it is: the line still exists, and the line is still a heading.
 * Only a change that actually deletes the line removes the range.
 *
 * That is the difference between this and {@link mapInlineRange}. A
 * conversion replaces `g/ram[r` with the shorter `গ্রামের`, and the heading
 * has to survive that — the heading is a property of the line, not of the
 * word that was typed on it.
 *
 * @returns The mapped range, or `null` when the line no longer exists.
 */
function mapBlockRange(
  range: BlockRange,
  from: number,
  removed: number,
  inserted: number,
  delta: number,
  changedEnd: number,
): BlockRange | null {
  // A pure insertion before the range: the range shifts right.
  if (removed === 0) {
    if (from <= range.from) {
      return { ...range, from: range.from + inserted, to: range.to + inserted };
    }
    if (from < range.to) {
      return { ...range, to: range.to + inserted };
    }
    return range;
  }

  // The line was deleted — the text was removed and nothing took its place.
  if (inserted === 0 && range.from >= from && range.to <= changedEnd) return null;

  // The change is entirely before the range.
  if (changedEnd <= range.from) {
    return { ...range, from: range.from + delta, to: range.to + delta };
  }

  // The change is entirely after the range.
  if (from >= range.to) return range;

  // The change overlaps the range's start: the start stays, the end moves.
  if (from <= range.from) {
    return { ...range, to: range.to + delta };
  }

  // The change overlaps the range's end.
  return { ...range, to: range.to + delta };
}

/**
 * Map an inline range through a change.
 *
 * An inline range belongs to a *run of characters*, so replacing those
 * characters removes the run — the new text was never bold, and treating it
 * as bold would be a lie. This is the same rule the converted spans use.
 *
 * @returns The mapped range, or `null` when the run no longer exists.
 */
function mapInlineRange(
  range: InlineRange,
  from: number,
  removed: number,
  inserted: number,
  delta: number,
  changedEnd: number,
): InlineRange | null {
  // A pure insertion before the range: the range shifts right.
  if (removed === 0) {
    if (from <= range.from) {
      return { ...range, from: range.from + inserted, to: range.to + inserted };
    }
    if (from < range.to) {
      return { ...range, to: range.to + inserted };
    }
    return range;
  }

  // The run was wholly replaced or deleted.
  if (range.from >= from && range.to <= changedEnd) return null;

  // The change is entirely before the range.
  if (changedEnd <= range.from) {
    return { ...range, from: range.from + delta, to: range.to + delta };
  }

  // The change is entirely after the range.
  if (from >= range.to) return range;

  // The change overlaps the range's start: the start stays, the end moves.
  if (from <= range.from) {
    return { ...range, to: range.to + delta };
  }

  // The change overlaps the range's end.
  return { ...range, to: range.to + delta };
}

/**
 * Order two ranges by their start offset.
 */
function byFrom(a: { from: number }, b: { from: number }): number {
  return a.from - b.from;
}

/**
 * The lines a range covers, as line-aligned offsets.
 *
 * The result is the *union* of the lines the range touches: a selection
 * that starts in the middle of the first line and ends in the middle of the
 * last covers both of them whole, because a heading is a property of a
 * whole line.
 *
 * @param text The document text.
 * @param from The start of the selection.
 * @param to The end of the selection.
 * @returns The line-aligned range, or `null` when the range is empty.
 */
export function lineAlignedRange(
  text: string,
  from: number,
  to: number,
): { from: number; to: number } | null {
  if (to <= from) return null;

  const clampedFrom = Math.max(0, Math.min(from, text.length));
  const clampedTo = Math.max(clampedFrom, Math.min(to, text.length));

  const start = lineStartAt(text, clampedFrom);
  const end = lineEndAt(text, clampedTo);

  return { from: start, to: end };
}

/**
 * The offset of the start of the line holding `position`.
 *
 * @param text The document text.
 * @param position The offset to look up.
 */
export function lineStartAt(text: string, position: number): number {
  const clamped = Math.max(0, Math.min(position, text.length));
  const newline = text.lastIndexOf('\n', clamped - 1);
  return newline === -1 ? 0 : newline + 1;
}

/**
 * The offset just past the last character of the line holding `position`.
 *
 * The newline that ends the line is not included.
 *
 * @param text The document text.
 * @param position The offset to look up.
 */
export function lineEndAt(text: string, position: number): number {
  const clamped = Math.max(0, Math.min(position, text.length));
  const newline = text.indexOf('\n', clamped);
  return newline === -1 ? text.length : newline;
}

/**
 * The lines a document's text holds, as line-aligned ranges.
 *
 * @param text The document text.
 */
export function documentLines(text: string): { from: number; to: number }[] {
  const lines: { from: number; to: number }[] = [];
  let offset = 0;

  for (const line of text.split('\n')) {
    lines.push({ from: offset, to: offset + line.length });
    offset += line.length + 1;
  }

  return lines;
}

/**
 * Should the inline format be applied to this range, or removed from it?
 *
 * The answer follows the same rule the toolbar shows: a range that is
 * entirely covered by the format has the format *removed* (the user is
 * toggling it off), and anything else has it applied.
 *
 * @param formats The document's formats.
 * @param from The start of the range.
 * @param to The end of the range.
 * @param format The format in question.
 * @returns `true` when the format should be applied, `false` when removed.
 */
export function shouldApplyInline(
  formats: DocumentFormats,
  from: number,
  to: number,
  format: InlineFormat,
): boolean {
  return !formats.inlines.some(
    (range) => range.format === format && range.from <= from && range.to >= to,
  );
}
