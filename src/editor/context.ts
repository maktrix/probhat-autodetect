/**
 * The detector's context window, scoped to the current sentence.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * The detector resolves an ambiguous word (`na`, `to`, `banal`) by looking at
 * its neighbours. The Phase 3 decision scopes that window to the *current
 * sentence*, bounded by sentence punctuation (`.`, `!`, `?`, `।`, `॥`) and by
 * line breaks.
 *
 * Two details make this work in the editor, where the detector does not see
 * the raw text:
 *
 *   1. **The shadow text.** A neighbour that has already been converted is
 *      now Bengali, and Bengali carries no marker. But the detector's context
 *      logic depends on markers — `na` four tokens from a Probhat marker is
 *      Probhat. So the context is built from the *Latin* form of the
 *      sentence: the text as it was before conversion, with the already
 *      converted spans spliced back to their original Latin.
 *
 *   2. **The active word is excluded.** The word being classified is not its
 *      own context, and the detector's own `classifySentence()` skips it.
 */

import { tokenize, type ContextWord } from '../core/detector';
import { isLineBreak, isSentenceTerminator } from './vocab';

/**
 * How many neighbours on each side the detector considers.
 *
 * This is the detector's own default, kept here so the editor can build a
 * window of the default width without importing the detector's tuning
 * defaults. The two must agree, and the editor's tests assert the window's
 * width — so a change to the detector's default has to change this too.
 */
export const CONTEXT_RADIUS = 5;

/**
 * A piece of the sentence, with the text the detector should see.
 */
export interface ContextEntry {
  /** The token's Latin text — the pre-conversion form. */
  text: string;
  /** Where the token starts in the document. */
  from: number;
  /** Where the token ends in the document. */
  to: number;
}

/**
 * Find the bounds of the sentence containing `position`.
 *
 * The sentence runs from just after the previous terminator to just before
 * the next one. A terminator is itself excluded — it is punctuation, not
 * part of the sentence's words.
 *
 * @param text The full document text.
 * @param position The offset to locate.
 */
export function findSentenceBounds(
  text: string,
  position: number,
): { from: number; to: number } {
  const clamped = Math.max(0, Math.min(position, text.length));

  let from = 0;
  for (let i = clamped - 1; i >= 0; i -= 1) {
    const char = text[i] ?? '';
    if (isLineBreak(char) || isSentenceTerminator(char)) {
      from = i + 1;
      break;
    }
  }

  // Skip the whitespace that separates the sentence from its terminator, so
  // the sentence starts at its first word.
  while (from < text.length && /\s/.test(text[from] ?? '')) from += 1;

  let to = text.length;
  for (let i = clamped; i < text.length; i += 1) {
    const char = text[i] ?? '';
    if (isLineBreak(char) || isSentenceTerminator(char)) {
      to = i;
      break;
    }
  }

  // And drop the whitespace that precedes the terminator.
  while (to > from && /\s/.test(text[to - 1] ?? '')) to -= 1;

  return { from, to };
}

/**
 * A replacement of part of the document with the Latin it originally held.
 */
export interface ShadowReplacement {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** The Latin text that occupied the range before conversion. */
  latin: string;
}

/**
 * Build the sentence's tokens, with converted spans shown as their original
 * Latin.
 *
 * The returned entries carry the *document* offsets of the token, so a
 * caller can find the token for a given position.
 *
 * @param text The full document text.
 * @param position The offset to scope the sentence around.
 * @param replacements The already-converted spans and their original Latin.
 */
export function buildSentenceTokens(
  text: string,
  position: number,
  replacements: readonly ShadowReplacement[] = [],
): ContextEntry[] {
  const bounds = findSentenceBounds(text, position);
  const sentence = text.slice(bounds.from, bounds.to);

  // The shadow text: the sentence with each converted span swapped back to
  // its Latin. Offsets shift when a span is shorter or longer than its
  // Latin, so the token offsets are mapped back afterwards.
  const shadow = applyShadow(sentence, bounds.from, replacements);

  const tokens = tokenize(shadow.text);
  const entries: ContextEntry[] = [];

  let cursor = 0;
  for (const token of tokens) {
    const index = shadow.text.indexOf(token, cursor);
    const from = index >= 0 ? index : cursor;
    cursor = from + token.length;

    entries.push({
      text: token,
      from: bounds.from + from,
      to: bounds.from + from + token.length,
    });
  }

  return entries;
}

/**
 * The result of splicing the shadow text together.
 */
interface ShadowText {
  text: string;
  /** A map from shadow offset to document offset. */
  offsets: number[];
}

/**
 * Splice converted spans back to their Latin, keeping an offset map.
 */
function applyShadow(
  sentence: string,
  sentenceStart: number,
  replacements: readonly ShadowReplacement[],
): ShadowText {
  const relevant = replacements
    .filter((r) => r.to > sentenceStart && r.from < sentenceStart + sentence.length)
    .sort((a, b) => a.from - b.from);

  if (relevant.length === 0) {
    return {
      text: sentence,
      offsets: Array.from({ length: sentence.length + 1 }, (_, i) => sentenceStart + i),
    };
  }

  let text = '';
  const offsets: number[] = [];
  let cursor = 0;

  const push = (chunk: string, docStart: number): void => {
    for (let i = 0; i < chunk.length; i += 1) {
      text += chunk[i];
      offsets.push(docStart + i);
    }
  };

  for (const replacement of relevant) {
    const localFrom = Math.max(0, replacement.from - sentenceStart);
    const localTo = Math.min(sentence.length, replacement.to - sentenceStart);

    if (localFrom > cursor) {
      push(sentence.slice(cursor, localFrom), sentenceStart + cursor);
    }

    // The Latin that occupied the span. It is usually shorter than the
    // Bengali, so the offset map cannot be a straight shift; each Latin
    // character maps to the span's start.
    const latin = replacement.latin;
    for (let i = 0; i < latin.length; i += 1) {
      text += latin[i];
      offsets.push(sentenceStart + localFrom);
    }

    cursor = Math.max(cursor, localTo);
  }

  if (cursor < sentence.length) {
    push(sentence.slice(cursor), sentenceStart + cursor);
  }

  // The end offset.
  offsets.push(sentenceStart + sentence.length);

  return { text, offsets };
}

/**
 * Build the detector's context array for the word at `position`.
 *
 * The result is the neighbouring tokens, within ±{@link CONTEXT_RADIUS} tokens
 * of the token containing `position`. The token itself is excluded.
 *
 * The neighbours come out ordered by distance — the furthest on the left
 * first, then the nearest on each side — because the window is walked from
 * the left edge inwards. The detector does not rely on the order: it weighs
 * each neighbour by its own offset.
 *
 * Each neighbour carries its distance, because the detector's density rule
 * weighs a marker by how close it is: an adjacent Probhat word says far
 * more than one five tokens away.
 *
 * @param text The full document text.
 * @param position The offset of the word being classified.
 * @param replacements The already-converted spans and their original Latin.
 * @param radius How many neighbours on each side to include. Defaults to
 *   {@link CONTEXT_RADIUS}; the settings panel passes the user's chosen
 *   radius here.
 */
export function buildContext(
  text: string,
  position: number,
  replacements: readonly ShadowReplacement[] = [],
  radius: number = CONTEXT_RADIUS,
): ContextWord[] {
  const tokens = buildSentenceTokens(text, position, replacements);

  // The token containing the position. A caret exactly on a token boundary
  // belongs to the token that ends there, since the user is finishing it.
  let index = tokens.findIndex((t) => position >= t.from && position < t.to);
  if (index === -1 && tokens.length > 0) {
    index = tokens.findIndex((t) => position <= t.to);
  }
  if (index === -1) return [];

  const context: ContextWord[] = [];
  for (let offset = -radius; offset <= radius; offset += 1) {
    if (offset === 0) continue;
    const neighbour = tokens[index + offset];
    if (neighbour) context.push({ text: neighbour.text, offset });
  }

  return context;
}
