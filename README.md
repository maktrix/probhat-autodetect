# Probhat Auto-Detect Editor

A web editor that detects when English-keyboard input is really Probhat Bangla
and converts it to Bengali in place.

You type `s/bBab[r` on an English keyboard; the editor notices that it is
Bengali, and renders it as `স্বভাবের`. Real English words are left alone.

> **ব্যবহার করতে চান?** [ব্যবহার-নির্দেশনা.md](ব্যবহার-নির্দেশনা.md) — নামানো, ইনস্টল করা ও ব্যবহারের নির্দেশনা বাংলায়।

## Status

All seven phases of the build plan are complete.

| Phase | What | State |
|---|---|---|
| 0 | Ground-truth data | Done — hand-typed by the domain expert |
| 1 | Converter core | Done |
| 2 | Detector | Done |
| 3 | Web editor shell | Done |
| 4 | Correction and control UX | Done |
| 5 | Evaluation and hardening | Done |
| 6 | Packaging | Done |

The build plan itself is in
[`Probhat Auto-Detect Editor Phases and Prompts.md`](Probhat%20Auto-Detect%20Editor%20Phases%20and%20Prompts.md).

## Getting started

```bash
npm install
npm test              # the test suite
npm run typecheck     # tsc --noEmit
npm run dev           # the dev server
```

## Scripts

| Script | What it does |
|---|---|
| `npm test` | The whole test suite (`vitest run`). |
| `npm run test:watch` | The same suite, in watch mode. |
| `npm run test:e2e` | The browser tests (`playwright test`) — the editor driven in a real Chromium. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run eval` | The detector's precision/recall report against the hand-typed ground truth and the full English dictionary. |
| `npm run eval:mixed` | The Phase 5 harness: false conversions per 1,000 English words and missed conversions per 1,000 Probhat words, on the mixed corpus. |
| `npm run dev` | The Vite dev server. |
| `npm run build` | The production build into `dist/`, including the service worker and the web manifest. |
| `npm run build:single` | The single-file build into `dist-single/` — one HTML file with everything inlined. |
| `npm run preview` | Serves the built output. |

### The browser tests

The suite under `tests/` runs in Node and jsdom, which is enough for the
logic but not for the parts that only exist in a browser: the download the
export button offers, the keyboard shortcut, the conversion happening in the
editor as a word is finished. Those live in `e2e/` and are driven by
Playwright against a real Chromium.

```bash
npx playwright install chromium   # once, to fetch the browser
npm run test:e2e
```

Playwright starts the dev server itself, so nothing needs to be running
beforehand. The tests read the downloaded file back with a zip reader of
their own, so the export is checked the way a reader checks it: the first
entry must be `mimetype`, stored uncompressed.

`npm run eval` and `npm run eval:mixed` print the two numbers that decide
whether the editor is usable, and the harness always prints them together:
a threshold change that improves one and ruins the other is not an
improvement. Run both after any change to `src/core/detector.ts`.

## Layout

```
src/core/            the pure logic — no DOM, no network, no editor state
  converter.ts       convert(latin) -> bangla
  detector.ts        classify(word) -> {label, confidence, scores}
  wordlists.ts       wordlist parsing and lookup
src/editor/          the editor's own layers
  view.ts            the CodeMirror view — the only module that touches the DOM
  pipeline.ts        the conversion pipeline, as a pure plan
  decision.ts        whether a word becomes Bengali
  context.ts         the detector's context window, scoped to the sentence
  wordrange.ts       the word the user is still typing
  spans.ts           converted-span bookkeeping
  toggle.ts          toggling a word between its Latin and Bengali forms
  protected.ts       URLs, emails, code and quotes the converter must not touch
  modes.ts           the three operating modes
  modeswitcher.ts    the mode switcher (DOM)
  wordcontrol.ts     what the click-to-toggle control offers
  popover.ts         the popover over a clicked word (DOM)
  settings.ts        the never-convert list and the detector's thresholds
  settingspanel.ts   the settings drawer (DOM)
  ignorelist.ts      the never-convert list on its own
  drafts.ts          local drafts in localStorage
  draftswitcher.ts   the draft switcher panel (DOM)
  export.ts          .txt and .odt export
  wordlists.ts       browser-side wordlist loading
src/main.ts          the application entry point — the only place the DOM is wired
testdata/            the hand-typed ground truth
data/                the reference wordlists
scripts/             the evaluation harnesses
tests/               the test suite (Node and jsdom)
e2e/                 the browser tests (Playwright and Chromium)
```

### The two kinds of module

Everything under `src/core/` is **pure**: deterministic, side-effect-free, and
importable outside a browser. No DOM, no network, no editor state. That is what
lets the detector and the converter be tested in Node and reused by the
evaluation harnesses.

Most of `src/editor/` is pure too, and says so at the top of the file. The
exceptions are the four DOM modules — `view.ts`, `popover.ts`,
`settingspanel.ts`, `draftswitcher.ts` and `modeswitcher.ts` — plus
`wordlists.ts`, whose only DOM-aware operation is the `fetch` of the
dictionaries. The DOM modules follow one rule: **they decide nothing.** The
modes, the words the settings drawer offers, the actions the word control
offers and the drafts themselves all live in a pure module next door; the DOM
module reads them and writes them back. That is what keeps the UI testable
without a browser, and it is why the test suite runs in jsdom only where
CodeMirror is genuinely needed. What jsdom cannot cover — the download, the
keyboard shortcut, the conversion happening on screen — is covered by the
Playwright tests in `e2e/`.

## How the detector decides

`classify(word)` returns `{ label, confidence, scores }` where `label` is
`english`, `probhat`, or `unsure`. It reports a score per signal so the
reasoning is inspectable rather than a black box:

| Signal | Question |
|---|---|
| (a) | Is the word absent from the English dictionary? |
| (b) | Is the letter sequence implausible for English (`jjj`, `asdf`)? |
| (c) | Does it carry a slash or another symbol mid-word? |
| (d) | Are the capitals or punctuation in odd places? |
| (e) | Is the converted Bengali a valid Bengali word? |

Signal (e) is the strongest. If converting yields a real Bengali word while the
English reading is not a word, it is almost certainly Probhat.

### Sentence context, weighted by distance

Ambiguous words — `to` (টো), `na` (না), `banal` (বানাল) — are ordinary in both
scripts, so they are resolved by **sentence context**, not in isolation.

The window reaches **5 tokens** either side of the word, bounded by sentence
punctuation (`.`, `!`, `?`, `।`, `॥`) and by line breaks. Each neighbour is
weighted by its distance: a neighbour one token away counts fully, and the
weight **decays by 0.8 per token** of distance, so a neighbour four tokens away
counts `0.8³ = 0.51` and one five tokens away `0.8⁴ = 0.41`.

The **density** is the weighted share of the window that is Probhat, and the
word is Probhat when the density reaches **0.4**. In practice that means
roughly two Probhat neighbours out of five, or one adjacent Probhat neighbour
plus one at distance two.

So a single distant marker is no longer decisive — that was the rule Phase 2
shipped, and it produced five false conversions on the corpora that the
weighted rule eliminated. A word sitting in English prose has an English
neighbourhood and its density stays below the threshold; a word inside Probhat
prose has Probhat on both sides and its density rises above it.

All three numbers — radius, decay and threshold — are tunable from the settings
drawer, and the values above are the ones the Phase 5 sweep selected: they keep
194 of the 195 context-only ground-truth tokens with no false conversions.

A hyphen is word-internal in *both* scripts (`R-yr` → ড়-এর, and
`well-known`), so it is never a signal on its own. A hyphenated token is
judged by its parts instead, and when the parts genuinely do not settle it
(`X-ray` and `M-yr` have the same shape), the sentence decides.

## Using the editor

### Typing and conversion

The editor converts a word when it is *finished* — on a space or a piece of
punctuation. The conversion is applied as a single transaction, so the
document never shows an intermediate state, and the caret is computed from the
plan rather than restored by hand. A word that has already been converted is
never re-evaluated, so editing inside it is safe.

### Correction

| Action | How |
|---|---|
| Undo the last auto-conversion | `Ctrl+Z` |
| Toggle a word between Latin and Bengali | Click the word |
| Never convert a word | The word control's "Never convert" action |

The never-convert list is permanent and applies to every document. It is
exported and imported with the settings.

### Modes

The switcher beside the toolbar sets the editor's operating mode:

- **Auto** — the detector decides. This is the default.
- **Always Bangla** — every eligible word becomes Bengali.
- **Always English** — nothing is converted.

### Drafts

The editor's text is saved to `localStorage` as you type, so a reload or a
crash does not lose your work. The **Drafts** button (or `Ctrl+D`) opens the
switcher, where you can list your drafts, open another one, create a new one,
duplicate the current one, rename it, or delete it. The draft that was open
when the editor last closed is resumed on the next visit.

A draft holds the *source* text — the Latin that produced every converted
span — not the converted Bengali. Restoring it therefore puts the editor back
to what you typed and lets the detector run again from scratch. Storing the
Bengali would freeze the detector's decisions into the document and make the
next word depend on the last one's verdict.

### Export

The toolbar exports the document in two formats:

- **`.txt`** — plain UTF-8, with a trailing newline and no byte-order mark.
- **`.odt`** — an OpenDocument text file, which LibreOffice, OpenOffice,
  Google Docs, Word and most other readers open natively. It carries the
  document's formatting: headings, bold and italic runs, quotes, and bullet
  and numbered lists all survive the round trip.

The `.odt` is built by hand rather than by a library — the package is a zip of
five small XML parts, and writing it directly keeps the export free of any
dependency. Three details matter for a reader to accept it:

- **`mimetype` comes first and is stored uncompressed.** A reader sniffs the
  file by its first bytes, so the package has to start with the literal MIME
  type.
- **A run's character properties live in a style, not on the run.** The `fo:`
  attributes of a `text:span` are ignored, so bold has to be a style in the
  content part that the span names.
- **Bengali is a complex script.** The font is named in the complex-script
  slots — `style:font-name-complex` and `fo:font-family` — or the conjuncts
  render in the wrong order.

`Ctrl+S` exports a `.odt` rather than saving the page — the draft is already
saved automatically.

### Offline use

The production build is a PWA: the app shell, the Bengali font and the two
wordlists are all precached, so the editor works with no network at all. It can
be installed from the browser.

## Building

```bash
npm run build        # dist/ — the deployable app, with the service worker
npm run build:single # dist-single/index.html — one self-contained file
```

The two builds differ in what they can be:

- **`dist/` — the PWA build.** The app shell, the Bengali font and the two
  wordlists are emitted as separate assets, and a service worker is registered
  to **precache** them. That precache is what makes the editor work with no
  network at all, and it is what lets the browser offer to install the editor.
  It needs a web server to be served from — that is where it is deployed.
- **`dist-single/index.html` — the standalone build.** Everything is
  **bundled and inlined** into the one file: the wordlists as strings, the font
  as a data URI, the favicon as a data URI, the script and styles inline. The
  result is self-contained, so it can be opened straight from disk
  (`file://`), emailed, or dropped on any static host. It is deliberately **not
  a PWA**: a service worker registered against a `file://` URL does nothing, so
  there is no precache and no installability — the assets are already in the
  file.

Both builds contain the same editor and the same wordlists; only the packaging
differs.

The export has no dependencies of its own: the `.odt` package is written
directly, so nothing extra is downloaded when a document is exported.

## Reference assets

Two files under `data/` are **inputs, not generated output**. They are the
dictionaries the detector consults, and they are as much a part of the ground
truth as the Probhat keymap is.

| File | Format | Size | Used for |
|---|---|---|---|
| `data/words.bn.txt` | newline-delimited UTF-8, one word per line | 80,169 entries | signal (e) — is the converted Bengali a real word? |
| `data/words.en.txt` | newline-delimited UTF-8, one word per line | 102,485 entries | signal (a) — is this an English word? |

Both are loaded by `src/core/wordlists.ts`:

- English entries are lowercased at parse time, so `Hello` and `hello` are one
  entry and the mixed case is gone after loading.
- Bengali entries are normalized to NFC, so the two spellings of a nukta letter
  (precomposed `ড়` and decomposed `ড` + `়`) fold onto one entry.

Neither file may be regenerated, re-sorted, or edited to make a test pass. They
are reference data, and the detector's behaviour is defined relative to them. If
a test fails because a word is missing from a dictionary, that is a report to
make, not a file to edit.

`testdata/probhat-map.json` is the same kind of asset, and the same rule
applies to it in a stronger form: it is the Probhat keymap itself, supplied by
the domain expert, and **it is never modified**. A failing pair is reported,
never patched.

## Ground truth

`testdata/pairs_combined.tsv` holds 249 sentences, each a Latin Probhat
sentence and the Bengali it should become, tab-separated. It is typed by hand
by the domain expert and is never generated.

`tests/pairs-combined.test.ts` runs it through the converter and the detector
as part of `npm test`, so a regression is a red build rather than a number in a
report nobody reads.
