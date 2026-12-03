/**
 * The ignore list: words the user never wants converted.
 *
 * Pure: no DOM, no network, no editor state. The store holds a set of
 * words and answers questions about it; persistence is somebody else's job.
 *
 * The list exists because the detector will occasionally get a word wrong,
 * and the user's correction is more authoritative than any threshold. A word
 * added here is never converted again, in any document, for as long as the
 * list is kept.
 *
 * Two decisions shape the store:
 *
 *   - **The word is stored as typed.** `g/ram[r` is stored as `g/ram[r`, not
 *     as its Bengali. The ignore list is consulted *before* conversion, so
 *     it must be keyed by the Latin the user typed — the same key the
 *     detector sees.
 *   - **The match is case-insensitive but the original case is kept.** The
 *     user typing `Bangla` and `bangla` means the same word, but the list
 *     should still show what they typed.
 */

/**
 * A store of words that must never be converted.
 */
export class IgnoreList {
  /** The words, keyed by their lower-cased form. */
  private readonly words = new Map<string, string>();

  /**
   * How many words are on the list.
   */
  get size(): number {
    return this.words.size;
  }

  /**
   * Every word on the list, in the order they were added.
   */
  get all(): readonly string[] {
    return [...this.words.values()];
  }

  /**
   * Is this word on the list?
   *
   * The comparison is case-insensitive, so `Bangla` and `bangla` are the
   * same entry.
   *
   * @param word The word to look up.
   */
  has(word: string): boolean {
    return this.words.has(normalizeKey(word));
  }

  /**
   * Add a word to the list.
   *
   * Adding a word that is already on the list keeps the first spelling, so
   * the list does not churn between `Bangla` and `bangla` as the user
   * retypes it.
   *
   * @param word The word to ignore.
   * @returns `true` when the word was newly added.
   */
  add(word: string): boolean {
    const key = normalizeKey(word);
    if (key.length === 0) return false;
    if (this.words.has(key)) return false;
    this.words.set(key, word);
    return true;
  }

  /**
   * Remove a word from the list.
   *
   * @param word The word to stop ignoring.
   * @returns `true` when the word was on the list.
   */
  remove(word: string): boolean {
    return this.words.delete(normalizeKey(word));
  }

  /**
   * Toggle a word on the list.
   *
   * @param word The word to toggle.
   * @returns `true` when the word is on the list afterwards.
   */
  toggle(word: string): boolean {
    const key = normalizeKey(word);
    if (this.words.has(key)) {
      this.words.delete(key);
      return false;
    }
    if (key.length === 0) return false;
    this.words.set(key, word);
    return true;
  }

  /**
   * Forget every word.
   */
  clear(): void {
    this.words.clear();
  }

  /**
   * The words as a plain list, for serialisation.
   */
  toArray(): string[] {
    return this.all.slice();
  }

  /**
   * Replace the contents of the list.
   *
   * Entries that are not strings are ignored rather than throwing, because
   * this is how a list read back from storage arrives.
   *
   * @param words The words to ignore.
   */
  load(words: readonly string[]): void {
    this.words.clear();
    for (const word of words) {
      if (typeof word !== 'string') continue;
      const key = normalizeKey(word);
      if (key.length === 0) continue;
      if (this.words.has(key)) continue;
      this.words.set(key, word);
    }
  }
}

/**
 * The key a word is stored under.
 *
 * Case is folded, and the surrounding whitespace is trimmed — a word
 * copied with a trailing space is still that word.
 */
function normalizeKey(word: string): string {
  return word.trim().toLowerCase();
}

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
 * The key the ignore list is stored under.
 */
export const IGNORE_LIST_KEY = 'probhat.ignore-list';

/**
 * Load the ignore list from storage.
 *
 * A missing entry is an empty list, and a corrupt entry is an empty list
 * too: a broken ignore list must not stop the editor from starting.
 *
 * @param storage Where to read from.
 */
export function loadIgnoreList(storage: StringStorage): IgnoreList {
  const list = new IgnoreList();

  let raw: string | null = null;
  try {
    raw = storage.getItem(IGNORE_LIST_KEY);
  } catch {
    // Storage can throw when it is unavailable (private mode, a disabled
    // cookie policy). An empty list is the right answer either way.
    return list;
  }

  if (raw === null) return list;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      list.load(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Corrupt JSON: start empty rather than throw.
  }

  return list;
}

/**
 * Save the ignore list to storage.
 *
 * A storage failure is not fatal — the list still works for this session —
 * so the error is swallowed.
 *
 * @param list The list to save.
 * @param storage Where to write to.
 */
export function saveIgnoreList(list: IgnoreList, storage: StringStorage): void {
  try {
    storage.setItem(IGNORE_LIST_KEY, JSON.stringify(list.toArray()));
  } catch {
    // Nothing useful to do; the in-memory list still works.
  }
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
