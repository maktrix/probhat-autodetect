/**
 * The conversion pipeline.
 *
 * Pure: no DOM, no network, no editor state. It takes a document, a caret
 * position and a boundary character, and returns what should happen — the
 * text change and where the caret ends up.
 *
 * This is the piece that is testable in Node, and the CodeMirror layer is a
 * thin adapter over it: the adapter turns the returned plan into a
 * transaction.
 *
 * A *plan* is either:
 *
 *   - `convert`: replace a range with its Bengali, and move the caret.
 *   - `insert`: insert a boundary character (no word to convert).
 *   - `none`: nothing to do.
 */

import type { DetectorWordlists } from '../core/detector';
import { buildContext } from './context';
import { decideConversion, isInProtectedRegion, type EditorMode } from './decision';
import { findActiveWord } from './wordrange';
import type { ShadowReplacement } from './context';
import type { SpanStore } from './spans';
import type { IgnoreList } from './ignorelist';
import { findProtectedRanges, type ProtectedRange } from './protected';

/**
 * A plan for the editor to carry out.
 */
export interface ConversionPlan {
  /** What kind of change this is. */
  kind: 'convert' | 'insert' | 'none';
  /** Where the change starts. */
  from: number;
  /** Where the change ends. */
  to: number;
  /** The text to put in. */
  insert: string;
  /** Where the caret ends up afterwards. */
  caret: number;
  /** The Latin that was replaced, when this is a conversion. */
  latin?: string;
  /** The Bengali that replaced it, when this is a conversion. */
  bengali?: string;
  /** Why the word was not converted, when it was not. */
  reason?: string;
}

/**
 * The extra facts the pipeline needs beyond the document and the caret.
 */
export interface PipelineContext {
  /** The words the user never wants converted. */
  ignoreList?: IgnoreList | null;
  /**
   * The document's protected regions.
   *
   * When this is not given, the pipeline finds them itself. The caller
   * passes them in when it has already computed them, so the same scan is
   * not repeated for every keystroke.
   */
  protectedRanges?: readonly ProtectedRange[];
}

/**
 * Plan the conversion that a boundary keystroke should cause.
 *
 * The boundary character is inserted at the caret, and the word *behind* it
 * is converted. The word is closed first, so the caret ends after the
 * inserted boundary character.
 *
 * @param text The full document text.
 * @param caret The caret offset, before the keystroke.
 * @param boundary The boundary character the user typed.
 * @param lists The wordlists the detector consults.
 * @param spans The converted-span store.
 * @param mode The editor's operating mode.
 * @param extras The ignore list and the document's protected regions.
 */
export function planConversion(
  text: string,
  caret: number,
  boundary: string,
  lists: DetectorWordlists,
  spans: SpanStore,
  mode: EditorMode = 'auto',
  extras: PipelineContext = {},
): ConversionPlan {
  const word = findActiveWord(text, caret);

  // The boundary character is inserted where the caret was.
  const boundaryFrom = caret;
  const boundaryTo = caret;

  if (word.text.length === 0) {
    return {
      kind: 'insert',
      from: boundaryFrom,
      to: boundaryTo,
      insert: boundary,
      caret: boundaryFrom + boundary.length,
    };
  }

  // The word must not already be converted text.
  if (spans.overlaps(word.from, word.to)) {
    return {
      kind: 'insert',
      from: boundaryFrom,
      to: boundaryTo,
      insert: boundary,
      caret: boundaryFrom + boundary.length,
    };
  }

  // A word inside code or a quotation is not prose, so it is left as typed.
  const protectedRanges = extras.protectedRanges ?? findProtectedRanges(text);
  if (isInProtectedRegion(protectedRanges, word.from, word.to)) {
    return {
      kind: 'insert',
      from: boundaryFrom,
      to: boundaryTo,
      insert: boundary,
      caret: boundaryFrom + boundary.length,
      reason: 'protected-region',
    };
  }

  const replacements: ShadowReplacement[] = spans.all.map((span) => ({
    from: span.from,
    to: span.to,
    latin: span.latin,
  }));

  const context = buildContext(text, word.from, replacements);
  const decision = decideConversion(word.text, context, lists, mode, {
    ignoreList: extras.ignoreList ?? null,
    protectedRanges,
  });

  if (!decision.convert) {
    return {
      kind: 'insert',
      from: boundaryFrom,
      to: boundaryTo,
      insert: boundary,
      caret: boundaryFrom + boundary.length,
      ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
    };
  }

  // Two edits, in one transaction: the word becomes Bengali, and the
  // boundary character goes after it.
  //
  // The Bengali is usually longer than the Latin, so the boundary
  // character's offset moves. The caret ends after the boundary character.
  const bengali = decision.bengali;

  return {
    kind: 'convert',
    from: word.from,
    to: word.to,
    insert: bengali + boundary,
    caret: word.from + bengali.length + boundary.length,
    latin: word.text,
    bengali,
  };
}
