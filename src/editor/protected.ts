/**
 * Protected text: text the auto-converter must never touch.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * Two kinds of protection live here, and they need different tools:
 *
 *   - **Token protection** — URLs, emails, domains and hosts. These are
 *     recognised from the token alone, so the check is a function of one
 *     string.
 *   - **Range protection** — inline code, fenced code blocks, and quoted
 *     text. These are recognised from the *surrounding document*, so the
 *     check is a function of the text and an offset.
 *
 * The reason for protecting any of them is not that the text is English. It
 * is that code and quotes are *not prose*: the detector's word-level
 * judgement has nothing to say about them, and a false positive inside
 * `` `foo` `` corrupts something the user cannot easily undo. Protecting
 * them is cheaper than being right about them.
 *
 * The token protection is deliberately conservative — it protects whole
 * tokens, so a token that merely *contains* a dot is not automatically
 * protected. `e.g.` and `Ph.D.` are not domains, and protecting them would
 * be wrong.
 *
 * The range protection is likewise conservative in the direction of not
 * protecting too much: a single quote character in ordinary prose (`don't`)
 * does not start a quoted region, only a quote that opens a region does.
 */

/**
 * A token that must be left as typed.
 */
export interface ProtectedToken {
  /** The token's text, exactly as it appears. */
  text: string;
  /** Which family it belongs to. */
  kind: 'url' | 'email' | 'domain';
}

/**
 * A region of the document that must be left as typed.
 */
export interface ProtectedRange {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** Which family it belongs to. */
  kind: 'code' | 'code-block' | 'quote';
}

/**
 * A URL scheme. `www.` is handled separately, since it has no scheme.
 */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * An email address.
 *
 * The local part allows the characters that appear in real addresses
 * (`user.name+tag-1`), and the domain part requires a dot and a two-letter
 * or longer TLD, so `a@b` is not treated as an address.
 */
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/**
 * A domain or host.
 *
 * Requires at least one dot and a two-letter or longer TLD, and each label
 * must be a valid hostname label: alphanumeric with interior hyphens.
 *
 * `e.g.` does not match (the TLD is one letter). `Ph.D.` does not match (same
 * reason). `example.com` does match.
 */
const DOMAIN =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/**
 * A host with a port, e.g. `localhost:8080` or `example.com:3000`.
 */
const HOST_WITH_PORT = /^[A-Za-z0-9.-]+:\d{1,5}$/;

/**
 * Is this token a protected URL, email, or domain/host?
 *
 * @param token The token to test, without surrounding whitespace.
 * @returns The protected-token description, or `null` when the token is
 *   ordinary prose and may be considered for conversion.
 */
export function classifyProtected(token: string): ProtectedToken | null {
  if (token.length === 0) return null;

  if (URL_SCHEME.test(token)) {
    return { text: token, kind: 'url' };
  }

  if (EMAIL.test(token)) {
    return { text: token, kind: 'email' };
  }

  // `www.example.com` is a URL in everything but its scheme.
  if (/^www\./i.test(token) && DOMAIN.test(token.slice(4))) {
    return { text: token, kind: 'url' };
  }

  if (DOMAIN.test(token)) {
    return { text: token, kind: 'domain' };
  }

  if (HOST_WITH_PORT.test(token)) {
    return { text: token, kind: 'domain' };
  }

  return null;
}

/**
 * Is this token protected?
 *
 * @param token The token to test, without surrounding whitespace.
 */
export function isProtected(token: string): boolean {
  return classifyProtected(token) !== null;
}

/**
 * Find the fenced code blocks in the text.
 *
 * A fence is three or more backticks at the start of a line, optionally
 * followed by an info string. The block runs until the next line that starts
 * with at least as many backticks, or to the end of the text.
 *
 * The fence markers themselves are included in the range, because they are
 * code too.
 *
 * @param text The full document text.
 */
export function findCodeBlocks(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];
  const lines = splitLines(text);

  let offset = 0;
  let open: { from: number; marker: string } | null = null;

  for (const line of lines) {
    const lineFrom = offset;
    const lineTo = offset + line.text.length;
    offset = lineTo + 1; // +1 for the newline that `splitLines` consumed.

    const fence = matchFence(line.text);

    if (open === null) {
      if (fence) {
        open = { from: lineFrom, marker: fence.marker };
      }
      continue;
    }

    // Inside a block: a fence of the same or greater length closes it.
    if (fence && fence.marker.length >= open.marker.length) {
      ranges.push({ from: open.from, to: lineTo, kind: 'code-block' });
      open = null;
    }
  }

  // An unclosed fence runs to the end of the text.
  if (open !== null) {
    ranges.push({ from: open.from, to: text.length, kind: 'code-block' });
  }

  return ranges;
}

/**
 * Find the inline code spans in the text.
 *
 * An inline code span is delimited by matching backtick runs, as in
 * `` `foo` ``. A double-backtick span may contain single backticks.
 *
 * Only spans that are properly closed are returned: an unclosed backtick is
 * a stray character, not the start of code, and treating it as code would
 * protect the rest of the document.
 *
 * @param text The full document text.
 */
export function findInlineCode(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];

  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i += 1;
      continue;
    }

    // Measure the opening backtick run.
    const openStart = i;
    let openLength = 0;
    while (text[i + openLength] === '`') openLength += 1;

    // Find a closing run of exactly the same length.
    const closeStart = findClosingBackticks(text, openStart + openLength, openLength);
    if (closeStart === -1) {
      // No closing run: this backtick is stray. Skip the whole run and
      // keep looking.
      i = openStart + openLength;
      continue;
    }

    ranges.push({
      from: openStart,
      to: closeStart + openLength,
      kind: 'code',
    });

    i = closeStart + openLength;
  }

  return ranges;
}

/**
 * Find the quoted regions in the text.
 *
 * Two quoting styles are recognised:
 *
 *   - A **block quote**, a line that starts with `>`. The quote runs until a
 *     line that does not.
 *   - A **double-quoted region**, a run between two `"` characters.
 *
 * Single quotes are *not* treated as quoting, because they appear in
 * ordinary prose far too often (`don't`, `it's`, `the cats' toys`). Treating
 * them as quotes would protect real prose.
 *
 * @param text The full document text.
 */
export function findQuotes(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];

  ranges.push(...findBlockQuotes(text));
  ranges.push(...findDoubleQuotedRegions(text));

  return ranges.sort((a, b) => a.from - b.from);
}

/**
 * Every protected range in the text.
 *
 * @param text The full document text.
 */
export function findProtectedRanges(text: string): ProtectedRange[] {
  return [...findCodeBlocks(text), ...findInlineCode(text), ...findQuotes(text)].sort(
    (a, b) => a.from - b.from,
  );
}

/**
 * Is any part of this range inside a protected region?
 *
 * @param text The full document text.
 * @param from The start offset.
 * @param to The end offset.
 * @param ranges The protected ranges, as returned by {@link findProtectedRanges}.
 */
export function overlapsProtected(
  ranges: readonly ProtectedRange[],
  from: number,
  to: number,
): boolean {
  if (to <= from) return false;
  return ranges.some((range) => from < range.to && to > range.from);
}

/**
 * Is the offset inside a protected region?
 *
 * @param ranges The protected ranges.
 * @param position The offset to look up.
 */
export function isProtectedPosition(
  ranges: readonly ProtectedRange[],
  position: number,
): boolean {
  return ranges.some((range) => position >= range.from && position < range.to);
}

/**
 * A line of text, with its offset in the original document.
 */
interface Line {
  text: string;
}

/**
 * Split the text into lines, dropping the line terminators.
 */
function splitLines(text: string): Line[] {
  return text.split('\n').map((line) => ({ text: line.replace(/\r$/, '') }));
}

/**
 * Does this line open or close a fence?
 */
function matchFence(line: string): { marker: string } | null {
  const match = /^\s*(`{3,})/.exec(line);
  if (!match) return null;
  return { marker: match[1]! };
}

/**
 * Find the closing backtick run of exactly `length` backticks.
 *
 * @param text The full document text.
 * @param from Where to start looking.
 * @param length How many backticks the closing run must have.
 * @returns The offset of the closing run, or `-1` when there is none.
 */
function findClosingBackticks(
  text: string,
  from: number,
  length: number,
): number {
  let i = from;

  while (i < text.length) {
    if (text[i] !== '`') {
      i += 1;
      continue;
    }

    let runLength = 0;
    while (text[i + runLength] === '`') runLength += 1;

    if (runLength === length) return i;

    // A run of a different length cannot close this span. Skip it whole,
    // so a run of three backticks is not mistaken for a run of one.
    i += runLength;
  }

  return -1;
}

/**
 * Find the block quotes: runs of lines that start with `>`.
 */
function findBlockQuotes(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];
  const lines = splitLines(text);

  let offset = 0;
  let open: number | null = null;
  let openTo = 0;

  for (const line of lines) {
    const lineFrom = offset;
    const lineTo = offset + line.text.length;
    offset = lineTo + 1;

    const isQuote = /^\s*>/.test(line.text);

    if (isQuote && open === null) {
      open = lineFrom;
      openTo = lineTo;
      continue;
    }

    if (isQuote && open !== null) {
      openTo = lineTo;
      continue;
    }

    if (!isQuote && open !== null) {
      // The quote ends at the end of the last quoted line, not at the start
      // of the line that broke it: the newline between them belongs to
      // neither the quote nor the prose that follows.
      ranges.push({ from: open, to: openTo, kind: 'quote' });
      open = null;
    }
  }

  if (open !== null) {
    ranges.push({ from: open, to: openTo, kind: 'quote' });
  }

  return ranges;
}

/**
 * Find the double-quoted regions.
 *
 * A region runs from an opening `"` to the next `"`. An unpaired quote does
 * not open a region, so ordinary prose containing a stray quote is not
 * protected.
 */
function findDoubleQuotedRegions(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];

  let i = 0;
  while (i < text.length) {
    if (text[i] !== '"') {
      i += 1;
      continue;
    }

    const close = text.indexOf('"', i + 1);
    if (close === -1) {
      // An unpaired quote opens nothing.
      break;
    }

    ranges.push({ from: i, to: close + 1, kind: 'quote' });
    i = close + 1;
  }

  return ranges;
}
