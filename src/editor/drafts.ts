/**
 * Local drafts: the editor's text, kept in `localStorage` so a reload or a
 * crash does not lose the user's work.
 *
 * Pure: no DOM, no network, no editor state. The store holds the drafts and
 * answers questions about them; persistence is somebody else's job.
 *
 * Four decisions shape the store:
 *
 *   - **The auto-saved text is the *source* text, not the converted text.**
 *     The editor keeps a shadow of the Latin that produced every converted
 *     span, so the draft restores as Latin and the detector can run again
 *     from scratch. Storing the Bengali would freeze the detector's decisions
 *     into the document and make the next word depend on the last one's
 *     verdict.
 *
 *   - **Drafts live under their own key.** The ignore list has its own key
 *     (`probhat.ignore-list`), and a draft must never clobber it. The
 *     draft keys are namespaced under `probhat.draft.` and the ignore list's
 *     key is never one of them.
 *
 *   - **A corrupt draft is dropped, not repaired.** A half-written JSON blob
 *     is not worth guessing at; the user is better served by an empty draft
 *     than by a garbled one.
 *
 *   - **Saving is cheap and synchronous.** `localStorage` writes are
 *     synchronous, so the auto-save is debounced by the caller rather than
 *     queued in the background.
 */

import {
  emptyFormats,
  lineEndAt,
  lineStartAt,
  type BlockFormat,
  type BlockRange,
  type DocumentFormats,
  type InlineRange,
} from './formatting';

/**
 * A place to store a string.
 *
 * The browser's `localStorage` satisfies this, and so does a plain object,
 * which is what the tests use.
 */
export interface StringStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The prefix every draft key carries.
 *
 * The ignore list's key is `probhat.ignore-list`, which does not start with
 * this prefix, so the two can never collide.
 */
export const DRAFT_KEY_PREFIX = 'probhat.draft.';

/**
 * The key the "last draft" pointer lives under.
 *
 * A separate pointer, rather than a special draft name, so that switching
 * drafts does not have to rewrite the slot's own contents.
 */
export const LAST_DRAFT_KEY = 'probhat.draft.last';

/**
 * The name of the draft the editor uses unless the user picks another.
 */
export const DEFAULT_DRAFT = 'main';

/**
 * A saved draft.
 */
export interface Draft {
  /** The draft's name — the key's stem after the prefix. */
  name: string;
  /** The document text, in its Latin source form. */
  text: string;
  /** When the draft was last saved, as an ISO timestamp. */
  updatedAt: string;
  /** The document's formatting, in its Latin source form. */
  formats: DocumentFormats;
}

/**
 * The shape stored under a draft key.
 *
 * `formats` is optional, because a draft saved before the editor had
 * formatting carries no formatting at all — and an old draft must still
 * open.
 */
interface StoredDraft {
  text: string;
  updatedAt: string;
  formats?: DocumentFormats | undefined;
}

/**
 * The drafts, as the editor sees them.
 */
export class DraftStore {
  /** The storage the drafts live in. */
  private readonly storage: StringStorage;

  /** The name of the draft currently open. */
  private current: string;

  /**
   * @param storage Where the drafts are kept.
   * @param current The draft to open.
   */
  constructor(storage: StringStorage, current: string = DEFAULT_DRAFT) {
    this.storage = storage;
    this.current = normalizeName(current);
  }

  /**
   * The name of the draft currently open.
   */
  get currentName(): string {
    return this.current;
  }

  /**
   * Open a different draft.
   *
   * The caller is responsible for saving the outgoing draft first; this
   * method only moves the pointer.
   *
   * @param name The draft to open.
   */
  select(name: string): void {
    this.current = normalizeName(name);
    try {
      this.storage.setItem(LAST_DRAFT_KEY, this.current);
    } catch {
      // A storage failure must not stop the user from switching drafts.
    }
  }

  /**
   * Every draft that exists, in the order they were last saved — most
   * recent first.
   */
  list(): Draft[] {
    const drafts: Draft[] = [];
    for (const key of this.keys()) {
      const draft = this.read(key);
      if (draft) drafts.push(draft);
    }
    drafts.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    return drafts;
  }

  /**
   * The names of every draft that exists.
   */
  names(): string[] {
    return this.list().map((d) => d.name);
  }

  /**
   * Does a draft with this name exist?
   *
   * @param name The draft's name.
   */
  has(name: string): boolean {
    return this.read(this.keyFor(name)) !== null;
  }

  /**
   * Read a draft.
   *
   * A missing or corrupt draft reads as `null` rather than as empty text, so
   * the caller can tell "no draft" from "an empty draft".
   *
   * @param name The draft's name. Defaults to the current draft.
   */
  readDraft(name: string = this.current): Draft | null {
    return this.read(this.keyFor(name));
  }

  /**
   * The text of a draft, or an empty string when there is none.
   *
   * @param name The draft's name. Defaults to the current draft.
   */
  readText(name: string = this.current): string {
    return this.readDraft(name)?.text ?? '';
  }

  /**
   * Save a draft.
   *
   * Saving an empty draft removes it instead, so an abandoned draft does not
   * linger in the list forever.
   *
   * @param name The draft's name. Defaults to the current draft.
   * @param text The document text, in its Latin source form.
   * @param updatedAt When the draft was saved. Defaults to now.
   * @param formats The document's formatting, in its Latin source form.
   */
  save(
    name: string = this.current,
    text: string,
    updatedAt: string = new Date().toISOString(),
    formats: DocumentFormats = emptyFormats(),
  ): void {
    const key = this.keyFor(name);
    if (text.length === 0) {
      this.remove(name);
      return;
    }
    const stored: StoredDraft = { text, updatedAt, formats };
    try {
      this.storage.setItem(key, JSON.stringify(stored));
    } catch {
      // A storage failure (quota, private mode) must not break the editor.
      return;
    }
    this.remember(name);
  }

  /**
   * Save the current draft.
   *
   * @param text The document text, in its Latin source form.
   * @param updatedAt When the draft was saved. Defaults to now.
   * @param formats The document's formatting, in its Latin source form.
   */
  saveCurrent(text: string, updatedAt?: string, formats?: DocumentFormats): void {
    if (formats) {
      this.save(this.current, text, updatedAt ?? new Date().toISOString(), formats);
      return;
    }
    this.save(this.current, text, updatedAt);
  }

  /**
   * Delete a draft.
   *
   * Deleting the current draft leaves the editor open on it, with empty
   * text — the caller decides what happens next.
   *
   * @param name The draft's name. Defaults to the current draft.
   */
  remove(name: string = this.current): void {
    try {
      this.storage.removeItem(this.keyFor(name));
    } catch {
      // Nothing useful to do.
    }
    this.forget(name);
  }

  /**
   * Delete every draft, except the current one.
   *
   * The current draft is kept so the editor does not lose its text under the
   * user when they clear the list.
   *
   * @returns How many drafts were deleted.
   */
  removeOthers(): number {
    const others = this.names().filter((name) => name !== this.current);
    for (const name of others) this.remove(name);
    return others.length;
  }

  /**
   * Copy a draft under a new name.
   *
   * @param from The draft to copy.
   * @param to The new name.
   * @returns `true` when the copy was made.
   */
  copy(from: string, to: string): boolean {
    const source = this.readDraft(from);
    if (!source) return false;
    const target = normalizeName(to);
    if (target.length === 0) return false;
    this.save(target, source.text, source.updatedAt, source.formats);
    return true;
  }

  /**
   * Rename a draft.
   *
   * The draft keeps its text and its timestamp; only its name changes. The
   * rename is refused when the new name is empty or already taken, because
   * renaming onto an existing draft would silently destroy that draft's
   * text.
   *
   * Renaming the current draft moves the pointer with it, so the editor
   * stays open on the same document.
   *
   * @param from The draft's current name.
   * @param to The new name.
   * @returns `true` when the draft was renamed.
   */
  rename(from: string, to: string): boolean {
    const source = normalizeName(from);
    const target = normalizeName(to);
    if (target.length === 0) return false;
    if (source === target) return true;
    if (this.has(target)) return false;

    const draft = this.readDraft(source);
    if (!draft) return false;

    // The text moves to the new key first, so a failure to write it leaves
    // the old draft intact rather than losing it.
    this.save(target, draft.text, draft.updatedAt, draft.formats);
    if (!this.has(target)) return false;

    this.remove(source);

    // The pointer follows the draft it names, so the editor stays open.
    if (this.current === source) {
      this.select(target);
    }

    return true;
  }

  /**
   * The name of the draft that was open when the editor last closed.
   *
   * Used to reopen the same draft on the next visit. A pointer that names no
   * draft — because it was written by an older build, or because it was
   * half-written — falls back to the current draft rather than inventing a
   * draft with a nonsense name.
   */
  lastOpened(): string {
    try {
      const raw = this.storage.getItem(LAST_DRAFT_KEY);
      if (typeof raw !== 'string') return this.current;
      const name = normalizeName(raw);
      if (name.length === 0) return this.current;
      // The pointer names a draft, so it must name one that exists. A
      // pointer to a deleted draft is no better than a corrupt one.
      if (!this.has(name)) return this.current;
      return name;
    } catch {
      return this.current;
    }
  }

  /**
   * The storage key a draft name maps to.
   *
   * @param name The draft's name.
   */
  private keyFor(name: string): string {
    return DRAFT_KEY_PREFIX + normalizeName(name);
  }

  /**
   * Every draft key in storage.
   *
   * `localStorage` has no key enumeration in the `StringStorage` interface,
   * so this reads the keys the store itself wrote — tracked in a side table
   * of known names — plus the current draft.
   *
   * The side table is what lets the editor list drafts without a richer
   * storage interface. It is itself stored, so drafts survive a reload.
   */
  private keys(): string[] {
    const known = this.readIndex();
    const keys = known.map((name) => this.keyFor(name));
    const currentKey = this.keyFor(this.current);
    if (!keys.includes(currentKey)) keys.push(currentKey);
    return keys;
  }

  /**
   * The names of the drafts that exist, as recorded in the index.
   */
  private readIndex(): string[] {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(INDEX_KEY);
    } catch {
      return [];
    }
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item): item is string => typeof item === 'string');
    } catch {
      return [];
    }
  }

  /**
   * Record a draft's name in the index.
   *
   * @param name The draft's name.
   */
  private remember(name: string): void {
    const normalized = normalizeName(name);
    if (normalized.length === 0) return;
    const known = this.readIndex();
    if (known.includes(normalized)) return;
    known.push(normalized);
    try {
      this.storage.setItem(INDEX_KEY, JSON.stringify(known));
    } catch {
      // Nothing useful to do.
    }
  }

  /**
   * Forget a draft's name in the index.
   *
   * @param name The draft's name.
   */
  private forget(name: string): void {
    const normalized = normalizeName(name);
    const known = this.readIndex().filter((item) => item !== normalized);
    try {
      this.storage.setItem(INDEX_KEY, JSON.stringify(known));
    } catch {
      // Nothing useful to do.
    }
  }

  /**
   * Read a draft out of storage.
   *
   * @param key The storage key.
   */
  private read(key: string): Draft | null {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(key);
    } catch {
      return null;
    }
    if (raw === null) return null;

    let stored: StoredDraft;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const candidate = parsed as Partial<StoredDraft>;
      if (typeof candidate.text !== 'string') return null;
      stored = {
        text: candidate.text,
        updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
        formats: readFormats(candidate.formats),
      };
    } catch {
      // Corrupt JSON: treat the draft as absent.
      return null;
    }

    return {
      name: key.slice(DRAFT_KEY_PREFIX.length),
      text: stored.text,
      updatedAt: stored.updatedAt,
      formats: stored.formats ?? emptyFormats(),
    };
  }
}

/**
 * The key the index of known draft names lives under.
 */
const INDEX_KEY = 'probhat.draft.index';

/**
 * A converted span, in the shape the draft store needs.
 *
 * The editor's own `ConvertedSpan` has the same shape, but the draft store
 * does not import it: a draft must not depend on the editor's internals, and
 * this keeps the store usable on its own.
 */
export interface DraftSpan {
  /** Inclusive start offset. */
  from: number;
  /** Exclusive end offset. */
  to: number;
  /** The Latin the span replaced. */
  latin: string;
}

/**
 * Restore the *source* text of a document: the Latin that produced every
 * converted span.
 *
 * The editor's text holds Bengali where a Probhat word was converted. A
 * draft that stored that text would freeze the detector's decisions into
 * the document — the next word would depend on the last one's verdict — and
 * the user could no longer edit a converted word without first reverting it.
 *
 * So the draft stores the Latin, and the editor re-runs the detector over
 * it when the draft is restored. The Latin is put back in place, span by
 * span, working backwards so that the offsets of the spans not yet handled
 * stay valid.
 *
 * @param text The document text, as the editor holds it.
 * @param spans The converted spans, in document order.
 */
export function toSourceText(text: string, spans: readonly DraftSpan[]): string {
  let out = text;

  // Backwards, so that replacing a later span does not move the offsets of
  // the earlier ones.
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!;
    if (span.from < 0 || span.to > out.length || span.from > span.to) continue;
    out = out.slice(0, span.from) + span.latin + out.slice(span.to);
  }

  return out;
}

/**
 * Read the formatting out of a stored draft.
 *
 * A draft written before the editor had formatting carries none, and one
 * written by a hand-edited storage value carries something arbitrary. Both
 * read as "no formatting" rather than as a crash or as a document whose
 * ranges point at nothing.
 *
 * @param value The stored value.
 */
function readFormats(value: unknown): DocumentFormats | undefined {
  if (!value || typeof value !== 'object') return undefined;

  const candidate = value as { blocks?: unknown; inlines?: unknown };
  if (!Array.isArray(candidate.blocks) || !Array.isArray(candidate.inlines)) return undefined;

  const blocks: BlockRange[] = [];
  for (const entry of candidate.blocks) {
    if (!entry || typeof entry !== 'object') continue;
    const range = entry as Partial<BlockRange>;
    if (typeof range.from !== 'number' || typeof range.to !== 'number') continue;
    if (!isBlockFormat(range.format)) continue;
    blocks.push({ from: range.from, to: range.to, format: range.format });
  }

  const inlines: InlineRange[] = [];
  for (const entry of candidate.inlines) {
    if (!entry || typeof entry !== 'object') continue;
    const range = entry as Partial<InlineRange>;
    if (typeof range.from !== 'number' || typeof range.to !== 'number') continue;
    if (range.format !== 'bold' && range.format !== 'italic') continue;
    inlines.push({ from: range.from, to: range.to, format: range.format });
  }

  return { blocks, inlines };
}

/**
 * Is this a block format the editor knows?
 */
function isBlockFormat(value: unknown): value is Exclude<BlockFormat, 'paragraph'> {
  return (
    value === 'h1' ||
    value === 'h2' ||
    value === 'h3' ||
    value === 'quote' ||
    value === 'bullet' ||
    value === 'number'
  );
}

/**
 * Restore the *source* formatting of a document: the formatting the Latin
 * source text carried before the spans were converted.
 *
 * `toSourceText` puts the Latin back in place of the Bengali, and that
 * substitution changes every offset after it: a span that was 5 Bengali
 * characters long and 7 Latin characters long pushes everything after it
 * three characters further right. The formatting has to be moved by the
 * same amount, or a heading would end up on the wrong words once the draft
 * was restored.
 *
 * The mapping is the mirror image of `toSourceText`'s: working backwards
 * through the spans, an offset *before* a span is unchanged, an offset
 * *after* a span shifts by the span's length difference, and an offset
 * *inside* a span shifts to the span's start — because the whole span is
 * replaced by a single run of Latin.
 *
 * A format range that ends up empty, or that no longer covers any text,
 * is dropped rather than kept as a range that points at nothing.
 *
 * @param text The document text, as the editor holds it.
 * @param spans The converted spans, in document order.
 * @param formats The document's formatting, as the editor holds it.
 */
export function toSourceFormats(
  text: string,
  spans: readonly DraftSpan[],
  formats: DocumentFormats,
): DocumentFormats {
  const blocks: BlockRange[] = [];
  const inlines: InlineRange[] = [];

  // A block range covers whole lines, so it is mapped like a line rather
  // than like a character run: a span that sits inside it does not split
  // it, because the line it covers survives the substitution.
  const blockMap = new Map<BlockRange, { from: number; to: number }>();
  for (const range of formats.blocks) {
    blockMap.set(range, mapSourceRange(range.from, range.to, spans));
  }

  for (const range of formats.inlines) {
    const mapped = mapSourceRange(range.from, range.to, spans);
    if (mapped.to <= mapped.from) continue;
    inlines.push({ from: mapped.from, to: mapped.to, format: range.format });
  }

  for (const range of formats.blocks) {
    const mapped = blockMap.get(range);
    if (!mapped) continue;
    if (mapped.to <= mapped.from) continue;
    blocks.push({ from: mapped.from, to: mapped.to, format: range.format });
  }

  // The block ranges are line-aligned in the source text too, and the
  // source text may have different line breaks than the converted one, so
  // they are re-aligned to the source's lines.
  const sourceText = toSourceText(text, spans);
  const aligned: BlockRange[] = [];

  for (const range of blocks) {
    const start = lineStartAt(sourceText, range.from);
    const end = lineEndAt(sourceText, range.to);
    if (end <= start) continue;
    aligned.push({ from: start, to: end, format: range.format });
  }

  return { blocks: aligned, inlines };
}

/**
 * Map one range's offsets back through the span substitution.
 *
 * @param from The range's start.
 * @param to The range's end.
 * @param spans The converted spans, in document order.
 */
function mapSourceRange(
  from: number,
  to: number,
  spans: readonly DraftSpan[],
): { from: number; to: number } {
  let start = from;
  let end = to;

  // Backwards, for the same reason `toSourceText` works backwards: an
  // earlier span's offsets are still valid.
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!;
    const latinLength = span.latin.length;
    const spanLength = span.to - span.from;
    const shift = latinLength - spanLength;

    // Both ends are before the span: unchanged.
    if (end <= span.from) continue;

    // Both ends are after the span: both shift by the span's difference.
    if (start >= span.to) {
      start += shift;
      end += shift;
      continue;
    }

    // The range straddles the span: the part before it stays, the part
    // after it shifts, and the span itself becomes the Latin run.
    if (start < span.from) {
      end += shift;
    } else {
      start = span.from;
      end = span.from + latinLength + (end - span.to);
    }
  }

  return { from: start, to: end };
}

/**
 * The key a draft name is normalized to.
 *
 * The name is trimmed and lower-cased so that `Main` and `main` are one
 * draft, and an empty name is rejected by the caller.
 */
function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Load a draft store, resuming the draft that was open when the editor last
 * closed.
 *
 * @param storage Where the drafts are kept.
 * @param current The draft to open when there is no pointer. Defaults to the
 *   draft the editor last had open.
 */
export function loadDraftStore(
  storage: StringStorage,
  current?: string,
): DraftStore {
  const store = new DraftStore(storage, current ?? DEFAULT_DRAFT);
  const last = store.lastOpened();
  store.select(last);
  return store;
}

/**
 * A `StringStorage` backed by a plain object, for tests and for the case
 * where the browser has no `localStorage`.
 */
export function memoryStorage(initial: Record<string, string> = {}): StringStorage {
  const data = new Map<string, string>(Object.entries(initial));

  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}
