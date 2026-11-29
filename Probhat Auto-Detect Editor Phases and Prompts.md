# Probhat Auto-Detect Editor: Phases and Prompts

A plan for building, with a CLI agentic coding tool, a web editor where you type in English with no input-method switch. The editor notices when a word is really Probhat Bangla typed on an English keyboard (nonsense in English, slashes used for conjuncts) and converts it to Bengali using the Probhat layout mapping.

The plan has about 6 phases plus a short phase 0 that you do by hand. Each phase should end with passing tests before the next prompt, so the agent never builds on a shaky base.

## Phase 0: You prepare the ground truth (no AI)

Don't let the agent recall the Probhat mapping from memory, because it will get some keys wrong. Give it a data file (JSON) with every key, Shift state, and its Bengali output, including where the hasanta and the slash-like keys sit. Also prepare a small test file of 100 to 200 real sentences typed both ways (Probhat-on-English-keyboard text and its correct Bengali). You are the expert here, so this file is your most valuable input.

## Phase 1: Converter core

> Build a pure TypeScript module `convert(latinText) → banglaText` using `probhat-map.json` (attached). Deterministic, key-by-key, handling Shift states and the hasanta/conjunct keys. No UI. Write unit tests from `pairs.tsv`. Report any pair that fails instead of changing the map.

Because Probhat is a fixed-position layout, this part is simple and fully testable.

## Phase 2: Detector (the hard part)

> Build `classify(word) → {english | probhat | unsure, confidence}`. Signals: (a) the word is not in an English dictionary, (b) implausible English letter sequences, (c) slashes/symbols mid-word, (d) capitals and punctuation in odd places, (e) the converted Bengali form is a valid word in a Bengali wordlist. Return per-signal scores. Evaluate on `pairs.tsv` plus an English corpus and report precision/recall, especially false positives on real English.

Signal (e) is strong: if converting gives a real Bengali word and the English reading is a non-word, it's almost certainly Probhat. Short words ("to", "a", "of") are the ambiguous ones, so use sentence context for them.

## Phase 3: Web editor shell

> Create a Vite web app with a text editor (CodeMirror 6 or contenteditable). As the user types, convert the finished word (on space/punctuation) using `classify` + `convert`. Use Noto Sans Bengali. Keep the cursor stable and don't re-convert already converted text.

## Phase 4: Correction and control UX

> Add: Ctrl+Z reverts the last auto-conversion to the original Latin, a click on any word toggles Latin/Bangla, a global Auto / Always-Bangla / Always-English switch, protected tokens (URLs, emails, code blocks, quoted text), and a small learning list ("never convert this word").

Wrong guesses are inevitable, so cheap one-keystroke recovery matters more than detector accuracy.

## Phase 5: Evaluation and hardening

> Build a test harness on a larger mixed English/Bengali corpus. Measure false conversions per 1,000 English words and missed conversions per 1,000 Bengali words. Tune thresholds. Test Unicode edge cases: ZWJ/ZWNJ, ref/ya-phala, kar ordering, normalization.

## Phase 6: Packaging

> Save to local storage, export .txt/.docx, PWA/offline support, keyboard shortcuts, and a settings page.

## Tips

- Use a CLAUDE.md file with the rules: "never modify probhat-map.json," "all conversion logic stays in the pure modules," "run tests before finishing."
- Ask for a plan before code in phases 2 and 3.
- Tune the detector against your own typing samples. Your real habits will beat any synthetic data.
