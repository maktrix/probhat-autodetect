/**
 * Converted-span bookkeeping.
 *
 * Pure: no DOM, no network, no editor state. The store holds offsets and
 * text, and maps those offsets through document changes.
 *
 * The rule this module enforces: **once a span is converted, it is never
 * re-evaluated and never mutated by the auto-converter.** Editing inside it
 * is the user's business.
 *
 * Two things make that work:
 *
 *   1. The store remembers each converted span and the Latin it replaced.
 *      The auto-converter consults it before considering a word.
 *   2. Offsets are *mapped* through each document change rather than
 *      recomputed by re-scanning. The mapping is exact and cheap, and it
 *      survives edits anywhere in the document.
 *
 * The mapping here is deliberately plain: a change is described by its
 * removed length and its inserted text, which is enough to shift every
 * offset. The editor adapts CodeMirror's `ChangeSet` to this shape.
 */

/**
 * A change to the document.
 */
export interface DocumentChange {
  /** Where the change starts. */
  from: number;
  /** How many characters were removed. */
  removed: number;
  /** How many characters were inserted. */
  inserted: number;
}

/**
 * A span that has been converted to Bengali.
 */
export interface ConvertedSpan {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** The Latin text the span replaced. */
  latin: string;
  /** The Bengali now in the document. */
  bengali: string;
}

/**
 * The store of converted spans.
 */
export class SpanStore {
  private spans: ConvertedSpan[] = [];

  /**
   * Every converted span, in document order.
   */
  get all(): readonly ConvertedSpan[] {
    return this.spans;
  }

  /**
   * How many spans are recorded.
   */
  get size(): number {
    return this.spans.length;
  }

  /**
   * Record a conversion.
   *
   * @param from The start offset of the converted range.
   * @param to The end offset of the converted range.
   * @param latin The Latin that was replaced.
   * @param bengali The Bengali that replaced it.
   */
  record(from: number, to: number, latin: string, bengali: string): void {
    this.spans.push({ from, to, latin, bengali });
    this.spans.sort((a, b) => a.from - b.from);
  }

  /**
   * Is any part of this range already converted?
   *
   * @param from The start offset.
   * @param to The end offset.
   */
  overlaps(from: number, to: number): boolean {
    // An empty range covers nothing, so it overlaps nothing.
    if (to <= from) return false;
    return this.spans.some((span) => from < span.to && to > span.from);
  }

  /**
   * The span containing `position`, if any.
   *
   * @param position The offset to look up.
   */
  spanAt(position: number): ConvertedSpan | undefined {
    return this.spans.find((span) => position >= span.from && position < span.to);
  }

  /**
   * Remove the span covering `position`.
   *
   * Used when the user deletes through a converted span: the span is no
   * longer a faithful record, so it must not shield the text the user types
   * afterwards.
   *
   * @param position The offset to look up.
   * @returns The removed span, if there was one.
   */
  removeAt(position: number): ConvertedSpan | undefined {
    const index = this.spans.findIndex(
      (span) => position >= span.from && position < span.to,
    );
    if (index === -1) return undefined;
    const [removed] = this.spans.splice(index, 1);
    return removed;
  }

  /**
   * Remove every span that overlaps a range.
   *
   * @param from The start offset.
   * @param to The end offset.
   */
  removeOverlapping(from: number, to: number): void {
    this.spans = this.spans.filter((span) => !(from < span.to && to > span.from));
  }

  /**
   * Map every stored offset through a document change.
   *
   * A change at `from` that removes `removed` characters and inserts
   * `inserted` shifts every offset at or after `from` by
   * `inserted - removed`. Offsets inside the changed range collapse to the
   * change's start, because the text they described no longer exists.
   *
   * A span whose whole range was deleted is dropped.
   *
   * @param change The change to apply.
   */
  applyChange(change: DocumentChange): void {
    const { from, removed, inserted } = change;
    const delta = inserted - removed;
    const changedEnd = from + removed;

    const next: ConvertedSpan[] = [];

    for (const span of this.spans) {
      // A pure insertion. The inserted text lands at `from`, and whether it
      // joins the span depends on where that is relative to the span's
      // bounds.
      if (removed === 0) {
        // At or after the span's end: the new text follows the span, which
        // does not move.
        if (from >= span.to) {
          next.push(span);
          continue;
        }

        // At the span's start: the new text precedes the converted text, so
        // the span moves right.
        if (from <= span.from) {
          next.push({
            ...span,
            from: span.from + inserted,
            to: span.to + inserted,
          });
          continue;
        }

        // Inside the span: the new text joins the converted text.
        next.push({ ...span, to: span.to + inserted });
        continue;
      }

      // The whole span was replaced or deleted. The user overwrote the
      // converted text; whatever they typed is theirs, so the span is no
      // longer a converted span.
      if (span.from >= from && span.to <= changedEnd) {
        continue;
      }

      // The change is entirely before the span: the span shifts right by the
      // change's delta.
      if (changedEnd <= span.from) {
        next.push({
          ...span,
          from: span.from + delta,
          to: span.to + delta,
        });
        continue;
      }

      // The change is entirely after the span: the span does not move.
      if (from >= span.to) {
        next.push(span);
        continue;
      }

      // The change overlaps the span's start: the span still starts where it
      // did, and its end moves by the change's delta.
      if (from <= span.from) {
        next.push({ ...span, to: span.to + delta });
        continue;
      }

      // The change overlaps the span's end: the span's end moves by the
      // change's delta.
      next.push({ ...span, to: span.to + delta });
    }

    this.spans = next;
  }

  /**
   * Forget every span.
   */
  clear(): void {
    this.spans = [];
  }
}
