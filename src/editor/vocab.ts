/**
 * Vocabulary shared by the editor's pure modules.
 *
 * Pure: no DOM, no network, no editor state. Everything here operates on
 * strings and offsets.
 */

/**
 * Sentence-terminating punctuation, used to bound the context window.
 *
 * The Bengali danda `।` is the ordinary full stop in Bangla prose and is
 * listed alongside the ASCII stops, because a Bengali sentence and an English
 * one are bounded the same way.
 *
 * A dot is included, but only as `.` — not the `.` inside `e.g.` or
 * `example.com`. The context builder treats those as part of a token, so the
 * dot never reaches this set as a standalone terminator.
 */
export const SENTENCE_TERMINATORS: ReadonlySet<string> = new Set([
  '.',
  '!',
  '?',
  '।', // Bengali danda
  '॥', // Bengali double danda
]);

/**
 * Characters that end a line and therefore end a sentence.
 *
 * A newline always bounds the context window: the detector's radius is five
 * tokens, and a line break is a natural place for a sentence to end even
 * when the prose continues on the next line.
 */
export function isLineBreak(char: string): boolean {
  return char === '\n' || char === '\r';
}

/**
 * Does this character end a sentence?
 *
 * @param char The character to test.
 */
export function isSentenceTerminator(char: string): boolean {
  return SENTENCE_TERMINATORS.has(char);
}

/**
 * The characters that may appear inside a Bengali word.
 *
 * The Bengali block (U+0980–U+09FF) plus ZWNJ and ZWJ. A token containing
 * any of these is Bengali text, not Latin that has yet to be converted.
 */
export function containsBengali(text: string): boolean {
  for (const char of text) {
    const cp = char.codePointAt(0);
    if (cp === undefined) continue;
    if (cp >= 0x0980 && cp <= 0x09ff) return true;
    if (cp === 0x200c || cp === 0x200d) return true;
  }
  return false;
}
