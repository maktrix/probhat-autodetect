# Probhat Auto-Detect Editor

A web editor that detects when English-keyboard input is really Probhat Bangla
and converts it to Bengali in place.

You type `In/q/rji*` on an English keyboard; the editor notices that it is
Bengali, and renders it as `ঈশ্বরের`. Real English words are left alone.

## Status

| Phase | What | State |
|---|---|---|
| 0 | Ground-truth data | Done — hand-typed by the domain expert |
| 1 | Converter core | Done |
| 2 | Detector | Done |
| 3 | Web editor shell | Not started |
| 4 | Correction and control UX | Not started |
| 5 | Evaluation and hardening | Not started |
| 6 | Packaging | Not started |

## Getting started

```bash
npm install
npm test            # the test suite
npm run typecheck   # tsc --noEmit
npm run eval        # the detector's precision/recall report
```

`npm run eval` reports the detector's recall on the hand-typed ground truth and
its false positives on real English. The numbers it prints are the ones that
decide whether the editor is usable, so run it after any change to
`src/core/detector.ts`.

## Layout

```
src/core/converter.ts   convert(latin) -> bangla      pure
src/core/detector.ts    classify(word) -> {label,...} pure
src/core/wordlists.ts   wordlist loading and lookup   pure
testdata/               the hand-typed ground truth
data/                   the reference wordlists
tests/                  the test suite
```

Everything under `src/core/` is **pure**: deterministic, side-effect-free, and
importable outside a browser. No DOM, no network, no editor state. That is what
lets the detector and the converter be tested in Node and reused by the
evaluation harness.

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

Ambiguous words — `to` (টো), `na` (না), `banal` (বানাল) — are ordinary in both
scripts, so they are resolved by **sentence context**, not in isolation. The
context window is ±5 tokens, and a single Probhat marker anywhere in that
window is decisive: Probhat prose is dense in hasanta slashes and interior
capitals, whereas English prose rarely has one.

A hyphen is word-internal in *both* scripts (`R-yr` → ড়-এর, and
`well-known`), so it is never a signal on its own. A hyphenated token is
judged by its parts instead, and when the parts genuinely do not settle it
(`X-ray` and `M-yr` have the same shape), the sentence decides.

## Ground truth

`testdata/pairs_combined.tsv` holds 249 sentences, each a Latin Probhat
sentence and the Bengali it should become, tab-separated. It is typed by hand
by the domain expert and is never generated.

`tests/pairs-combined.test.ts` runs it through the converter and the detector
as part of `npm test`, so a regression is a red build rather than a number in a
report nobody reads.
