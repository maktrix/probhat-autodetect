# PUKU.md

This file provides guidance to puku-cli when working with code in this repository.

## Project

Probhat Auto-Detect Editor — a web editor where English-keyboard input that is really
Probhat Bangla is detected and converted to Bengali in place.

The phase-by-phase build plan lives in `@Probhat Auto-Detect Editor Phases and Prompts.md`.
Read it before starting any phase; it defines the deliverables and prompts for Phases 0-6.

## Non-negotiable rules

- **Never modify `probhat-map.json`.** It is ground truth supplied by the domain expert.
  When a test pair fails, report the failing pair and the expected vs actual output — do
  not "fix" the map to make the test pass.
- **All conversion logic stays in pure modules.** `convert()` and `classify()` are
  deterministic, side-effect-free, and importable outside the UI. No DOM, network, or
  editor-state access inside them.
- **Run tests before finishing.** A phase is not done until its tests pass.

## Workflow

- **One phase at a time.** Implement the current phase, get its tests green, then stop
  and report. Do not start the next phase until the current one is reviewed.
- **Present a plan and wait for approval before writing code** — required for Phases 2
  and 3, and expected for any phase whose approach is not already spelled out in the
  phase document.
- Phase 0 (ground-truth data files) is done by the human, not the agent.

## Detector policy

- Signal (e) is the strongest: if converting yields a valid Bengali word while the
  English reading is not a word, treat it as Probhat.
- **Short or ambiguous words ("to", "a", "of") are resolved using sentence context**, not
  in isolation.
- Report per-signal scores from `classify()`, not just the final label, and report
  precision/recall on `pairs.tsv` plus false positives on real English.
- Cheap one-keystroke recovery matters more than detector accuracy: prefer a wrong
  conversion the user can undo over a missed conversion.

## Environment

- Node.js 24, npm 11. Package manager is npm — no pnpm/yarn/bun in this environment.
- Project scaffolding (package.json, tsconfig, Vite, test runner) is created in Phase 1.
  Until then, there is no `npm test` script to run.
