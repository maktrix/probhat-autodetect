# Phase 3 — Web editor shell: architecture plan

> Status: **awaiting approval**. No editor code has been written. This document is
> the plan for Phase 3 of `Probhat Auto-Detect Editor Phases and Prompts.md`.

The goal of this phase is a working editor shell: the user types on an English
keyboard, and when they finish a word, the editor notices that the word is
really Probhat Bangla and converts it to Bengali in place. Phases 4 and 5 add
the correction UX and the evaluation harness; this phase gets the pipeline into
a browser.

Everything here keeps `src/core/` pure. The editor is a *consumer* of
`convert()` and `classify()`, never a place where new conversion logic lives.

---

## 1. Editor engine: CodeMirror 6

**Recommendation: CodeMirror 6** (with `@codemirror/state` + `@codemirror/view`),
not `contenteditable`.

Why, against the three properties that matter here:

| Property | CodeMirror 6 | `contenteditable` |
|---|---|---|
| Cursor/selection stability across a programmatic replacement | **Native.** A transaction can specify an explicit selection, and the view applies it exactly. | Fragile. Replacing a DOM subtree resets the caret to the wrong place; browsers disagree about it, and Chrome inserts a `<div>`/`<br>` on the way in. |
| Rendering Bengali (complex script, conjuncts, ZWJ/ZWNJ) | **Native**, via the browser's own text rendering inside a `<div>`-based editor. | Same renderer, but the editor's own DOM mutation fights the browser's. |
| Non-IME Latin keystrokes mapped to Probhat | Plain key events, full control over `keydown`/input handling. | Same, but every "replace this word" is a DOM mutation. |

The decisive argument is the third phase requirement — *do not re-convert
already converted text* and *never jump the cursor*. In CodeMirror 6 a
conversion is a single transaction:

```ts
view.dispatch({
  changes: { from, to, insert: bengali },
  selection: { anchor: from + bengali.length },   // explicit, no guessing
  userEvent: 'input.complete',
});
```

The selection is stated, not inferred. With `contenteditable` the equivalent is
"read `selectionStart`, mutate `textNode.data`, restore `selectionStart`",
where the restore races the browser's own caret placement and fails on
composed-text nodes.

Cost note: CodeMirror 6 is ~200 KB minified. That matters for the single-file
build option in §4 — but `codemirror` supports `codemirror.js`/`basicSetup` as a
single ESM module, and Vite can bundle it into one HTML file. See §4.

**Hybrid rejected:** a `contenteditable` shell with a hidden `<textarea>` mirror
is the standard trick for autosize/IME, but it adds a second source of truth
for the selection and reintroduces every caret bug. Not worth it for a
single-paragraph-to-document editor.

### Cursor stability: the three rules

1. **Never guess the caret.** After a conversion, the caret is placed by
   arithmetic: `from + converted.length`. This is exact because the converted
   Bengali has a known UTF-16 length and CodeMirror positions are UTF-16
   offsets.
2. **Convert the word *behind* the caret, then leave the caret after the
   inserted text.** The user is typing; their cursor is at the end of the word
   they just finished. Converting the word before the caret and putting the
   caret at the end of the replacement is the only behaviour that matches
   expectation.
3. **Never convert a word the caret is inside.** If the user clicks back into a
   word and types, the word is still "open" — leave it alone until they
   leave it again.

### Non-IME Latin keystrokes

No IME is involved. Every keystroke is an ASCII Latin character that happens to
be a Probhat key. The editor does **not** intercept keys to convert them as
they are typed — that would prevent the user from typing English at all, and
would prevent undo of a half-typed word.

Instead: the Latin text is kept in the document verbatim while the word is
open, and the whole word is replaced in one transaction at the word boundary.
This is also what makes the one-keystroke recovery in Phase 4 trivial — the
original Latin is still in the document until the moment of conversion.

---

## 2. Word tokenization and boundary triggers

### The active word

The editor maintains the notion of an **active word**: the run of characters
around the caret that is still being typed. It is derived from the document
text, not from a separate buffer, so it cannot drift from the document.

The token boundary rules mirror `src/core/detector.ts` exactly — the editor
must not invent a second tokenizer that disagrees with the detector:

- **Separators** (end the word): whitespace, and the Probhat non-letter keys
  that are genuine punctuation (`,` `.` `;` `:` `!` `?` …). This is the
  detector's `WORD_SEPARATORS`.
- **The hyphen does not separate.** It is word-internal in *both* scripts
  (`R-yr` → ড়-এর, and `well-known`). The detector already excludes it, and the
  editor must exclude it identically — otherwise `R-yr` gets shredded the same
  way it did before the hyphen rule was found.
- **`/` and the other Probhat symbol keys stay attached.** `g/ram[r` is one
  word: the slash is the hasanta key. The editor's active-word scan therefore
  accepts any character that is a Probhat key (letter *or* symbol), which is
  the detector's `PROBHAT_LETTER_KEYS` plus `PROBHAT_NON_LETTER_KEYS`.
- **A dot stays inside the word only for a dotted initialism** (`e.g.`,
  `U.S.A.`, `Ph.D.`), exactly as `tokenize()` decides today.

**Concretely**, the editor reuses the detector's own separator set rather than
re-deriving it. The clean way to do this: export the separator predicate from
`src/core/detector.ts` as a pure function (e.g. `isWordBoundary(char)`) and
use it in the editor. That keeps one source of truth for tokenization, which
is exactly the class of bug the hyphen rule was.

### Trigger points

Conversion is triggered on a **word boundary**, never on a keystroke:

| Trigger | Action |
|---|---|
| Space | Close the active word, classify + convert it. |
| Enter | Close the active word, classify + convert it. |
| Punctuation (`,` `.` `;` `:` `!` `?` `)` …) | Close the active word, classify + convert it, then insert the punctuation. |
| Click away / selection change | Close the active word. |
| Blur | Close the active word. |

The boundary character itself is *inserted first*, then the word behind it is
converted — or equivalently, both happen in a single transaction with the
cursor arithmetic done against the post-insert positions. Doing it in one
transaction avoids an intermediate render and an intermediate caret position.

### Context

`classify()` takes a context array and `classifySentence()` builds a ±5-token
window. The editor must supply the *same* context, because the ground truth
depends on it: `na` (না) four tokens from a Probhat marker is Probhat, and
without the marker it is not.

The editor's context is **the sentence around the active word**, not the whole
document. Concretely:

- Take the text of the current line (or, better, the current *sentence* —
  the detector's window is 5 tokens, so a clause is enough).
- Tokenize it with `tokenize()`.
- Locate the active word's token index.
- Pass the ±5 neighbouring tokens to `classify()`, exactly as
  `classifySentence()` does.

**Important:** the context tokens are taken from the document *as it currently
stands*, which means neighbouring words that were already converted are now
Bengali. The detector's `classify()` handles this fine — it only looks at
ASCII letters for signal (b) and dictionary membership for (a)/(e), and a
Bengali neighbour contributes no English-word match and no marker, so it is
inert in the context. This is a deliberate design property, not an accident:
converted neighbours must not *create* a marker, or conversion would
cascade.

**But there is one thing to be careful about:** a converted neighbour that
contained a marker (say `g/ram[r` → গ্রাম) has had its marker removed by
conversion. So the *converted* neighbours no longer signal "this sentence is
Probhat". That means the context window for a second, ambiguous word may be
weaker than in the raw text.

The fix: keep a **shadow record of the pre-conversion Latin** for each
converted span, and build the context window from the *Latin* form of
neighbours. This is the same data Phase 4 needs for "toggle Latin/Bangla" and
"Ctrl+Z reverts the last conversion", so it is built once, in Phase 3, and
reused.

### The mode switch (Phase 4 groundwork)

The global Auto / Always-Bangla / Always-English switch is a Phase 4 feature,
but the editor must be architected so it is a *one-line* change later. The
conversion decision must live in exactly one function:

```ts
function shouldConvert(word: string, context: string[]): boolean
```

The mode switch changes what that function consults. It must not be sprinkled
through the transaction code.

---

## 3. Immutability of converted text

The rule: **once a span is converted to Bengali, it is never re-evaluated and
never mutated by the auto-converter.** Editing inside it is the user's business
(Phase 4's toggle), not the converter's.

### How this is enforced

**A. Converted spans are recorded, not re-scanned.** The editor keeps a list of
converted spans:

```ts
interface ConvertedSpan {
  from: number;      // document offset, adjusted on every doc change
  to: number;
  latin: string;     // the original Latin text (for Phase 4's revert/toggle)
  bengali: string;   // what replaced it
}
```

The auto-converter never scans these spans for conversion candidates. It only
ever considers the **active word**, which by construction is a Latin run that
has never been converted.

**B. Detection is "is this span already converted?" not "does it contain
Bengali?"** Two mechanisms, in order of reliability:

1. **Span bookkeeping** — the converted-span list. Precise, and cheap.
2. **A structural test** — a token is a conversion candidate only if it is
   *entirely* ASCII (letters, digits, and the Probhat symbol keys). A token
   containing any Bengali codepoint (U+0980–U+09FF, ZWJ, ZWNJ) is **not** a
   candidate. This is the belt-and-braces check that survives a span whose
   bookkeeping went stale (e.g. after a large paste, or a future feature that
   inserts text without going through the transaction path).

Rule 2 alone would be enough to prevent re-conversion, but rule 1 is what
makes the *context window* correct (see §2) and what Phase 4's revert needs.
Both are kept.

**C. Positions are tracked, not recomputed.** Offsets shift as the user types.
Two options:

- *Recompute by re-scanning the document* — O(n) per edit, and fragile.
- *Map through the change set* — each transaction's changes are known, so each
  stored offset can be mapped forward through them.

The editor uses CodeMirror's `ChangeSet` mapping (`tr.changes.mapPos`) to
adjust stored offsets after every transaction. This is exact and cheap.

**D. A converted span is inert even if the user types inside it.** If the caret
is inside a converted span, the auto-converter does nothing until the caret
leaves it. The user is editing Bengali text; the editor does not second-guess
them.

### The critical edge case: partial re-conversion of a word

Consider the user typing `In/q/rji*` and then hitting space. The editor
converts the whole word to ঈশ্বরের. Now the user puts the caret back inside it
and deletes a character. The span is still marked converted, so the editor
does not re-convert it. The user gets `শ্বরের` — Bengali with a deleted
character — which is what they asked for by editing it.

The failure mode to avoid is the opposite: deleting the *Latin* text and
retyping `In/q/rji` fresh in the same place. That must produce a fresh
conversion, because the new text is a new candidate. The span is invalidated
when the user deletes through it, so a fresh typed word converts normally.

---

## 4. Styling and bundling

### `src/core/` stays pure

The core modules must remain importable in Node, with no DOM access. The
Phase 3 code respects this:

- `src/core/` is not modified to know about CodeMirror. Any change to the
  detector (e.g. exporting `isWordBoundary`) is a *pure* addition.
- The editor lives in `src/editor/` (or `src/app/`), and is the only place that
  touches the DOM.
- The wordlists are loaded **in the browser** for the editor, but the loading
  code is `src/core/wordlists.ts`'s existing `parseWordlist` /
  `parseEnglishWordlist` — pure functions, reused verbatim. The editor fetches
  the raw text and parses it with the same functions the tests use. There is no
  second parser.

### Wordlist loading in the browser

`data/words.bn.txt` (1.87 MB) and `data/words.en.txt` (985 KB) are fetched as
text and parsed at startup. Parsing is a `Set` build over ~180k lines — fast
enough (tens of ms) but it must not block the first paint.

Options, in order of preference:

1. **Lazy-load the wordlists**, show the editor immediately, and enable
   auto-conversion once they are ready. The editor is usable (typing works)
   during load; conversion starts a beat later.
2. **Bundle the wordlists into the JS** — 2.8 MB of strings, base64/JSON
   inflated to ~4 MB, and the single-file build becomes unwieldy.
3. **Ship the wordlists as separate fetched assets** (recommended, and the
   default): `fetch('/data/words.bn.txt')`. Keeps the JS small, and the
   files are cacheable.

A phase-3 detail: the Vite dev server and the build must both serve `data/`.
Vite's `publicDir` defaults to `public/`, so the assets are either copied to
`public/data/` or served with a small plugin. **Decision: do not move the
files.** They live in `data/` at the repo root because that is where the tests
read them from, and moving them would break the "same files the tests use"
guarantee. Instead, a tiny Vite config sets `publicDir` to include `data/`, or
uses `server.fs.allow` plus an explicit copy step in the build.

### Font

`Noto Sans Bengali` — self-hosted, not a CDN link:

- Self-hosted so the app works offline (Phase 6) and so no external request
  leaks the user's typing.
- Loaded via `@fontsource/noto-sans-bengali` (npm) or a local `.woff2` under
  `public/fonts/`. **Recommendation: `@fontsource/noto-sans-bengali`** — it
  pins the version, keeps the font in the npm dependency tree, and Vite
  fingerprints the `.woff2` automatically.
- Font stack:

  ```css
  --font-bengali: 'Noto Sans Bengali', 'Noto Sans Bengali UI',
                   'SolaimanLipi', 'Kalpurush', 'Vrinda', 'Bangla MN',
                   'Nirmala UI', system-ui, sans-serif;
  ```

  The fallback chain ends with system fonts that ship with Bengali support on
  Windows (`Nirmala UI`) and macOS (`Bangla MN`), so a failed font load
  degrades to a readable Bengali rendering rather than tofu boxes.
- The font applies to the **Bengali runs only**, via a `.bn` class on the
  converted span, so Latin text keeps the UI's UI font. A single
  `font-family` that lists both Latin and Bengali fonts is simpler but makes
  the Latin text's metrics depend on whichever font is listed first — for a
  mixed-script editor, per-span classes are worth the extra markup.

### Single-file build option

Vite supports this out of the box via `vite-plugin-singlefile`, but with two
caveats for this project:

1. The wordlists are fetched as separate assets. In a single-file build they
  must be **inlined as strings** into the JS. That is the 2.8 MB decision
  above, but only for the single-file variant.
2. The Bengali font `.woff2` must be inlined as a data URI — Vite inlines
   assets under `assetsInlineLimit`; a Bengali subset font is typically
   100–200 KB, which is too large for the default 4 KB limit, so the limit is
   raised for the single-file build.

**Decision: ship two build targets.**
- `npm run build` — normal Vite build: JS bundle + `data/*.txt` + font as
  separate, cacheable assets. This is the primary target.
- `npm run build:single` — `vite-plugin-singlefile` with the wordlists and
  the font inlined. One `.html` file you can email or open from a USB stick.
  This is what Phase 6's "no server, just open the file" story needs.

Both are produced from the same source tree; only `vite.config.ts` differs
(mode + inline limit).

### Layout of the new code

```
src/
  core/              unchanged, pure, DOM-free
    converter.ts
    detector.ts
    wordlists.ts
  editor/            new — the only DOM-touching code
    view.ts          CodeMirror setup, theme, transactions
    wordrange.ts     the active-word scan (uses the core separator set)
    convertOnBoundary.ts   the boundary trigger + the single transaction
    spans.ts         converted-span bookkeeping + ChangeSet mapping
    context.ts       the ±5-token context window, built from Latin shadow text
    wordlists.ts     browser-side fetch + parse (reuses core parsers)
  app/               new — bootstrap, mode switch, wiring
```

`src/core/` gains at most one pure export (`isWordBoundary`, if the editor
needs it). Everything else in `src/core/` is untouched.

### Testing the editor

The editor logic is thin but not nothing, and the parts that can be tested
without a browser should be:

- **Pure, and therefore unit-tested in Node**: the active-word scan, the
  context-window builder, the span bookkeeping (mapping offsets through a
  change set), and the "is this a conversion candidate" structural test.
  These live in `src/editor/` but take plain strings and offsets — no DOM —
  so they can be tested with Vitest like everything else.
- **Not unit-tested**: the CodeMirror transaction plumbing. That is exercised
  by hand in the browser.

So the new code follows the same rule as the core: *the logic is pure, the DOM
is a thin adapter.* The rule that keeps `src/core/` DOM-free is thus not a
special case of the core, it is the project's rule for everything.

### Phase 3 deliverables

1. `vite.config.ts`, `index.html`, `src/main.ts` — the app shell.
2. `src/editor/` — the modules above.
3. `src/editor/*.test.ts` — the pure-logic unit tests.
4. `npm run dev` — a running editor; type Probhat, see Bengali.
5. `npm run build` and `npm run build:single` — both produce output.
6. `npm test` and `npm run typecheck` still green, and `npm run eval` unchanged
   (the core is untouched, so its numbers must not move).

### Explicitly out of scope for Phase 3

- Ctrl+Z revert of the last conversion, click-to-toggle, the Auto /
  Always-Bangla / Always-English switch, protected tokens, the never-convert
  list — **all Phase 4**. The architecture above is shaped so each of them is
  an additive change, not a rewrite: the revert uses the stored `latin`
  field, the toggle uses the stored span, the switch changes one function,
  protected tokens are a span class, the never-convert list is a lookup in
  `shouldConvert`.
- The mixed-corpus evaluation harness — **Phase 5**.
- Storage, export, PWA — **Phase 6**.

---

## Open questions for you

1. **Wordlist fetch vs. bundle.** The default plan fetches `data/*.txt` as
   separate assets (small JS, cacheable) and inlines them only for the
   single-file build. If you would rather have one code path and always inline,
   say so — the single-file build then becomes the only build.
2. **Conversion on punctuation.** The plan converts the word when the user
   types `.` or `,`. That means a sentence-ending period converts the word
   before it — correct, but it means a URL like `example.com` gets its `com`
   converted if `com` ever looks Probhat. Phase 4's protected tokens are the
   answer, but do you want a Phase 3 guard for "a dot between two word
   characters is not a boundary" (i.e. `example.com` stays one token)?
3. **Context window source.** The plan builds context from the current
   *sentence*. Should it be the current *line* instead? The detector's ±5
   token window means a line is nearly always enough, but a long line with no
   sentence punctuation could starve the window.
