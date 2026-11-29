---
name: phase-check
description: Run the Probhat editor's test suite and report pass/fail plus any Probhat mapping mismatches. Use at the end of a phase, or whenever you need to confirm the converter/detector is still green before continuing.
---

# Phase check

Verifies the current phase's tests and surfaces Probhat mapping mismatches for the human
to review.

## Steps

1. Identify the project root: the directory containing `PUKU.md`. The plan document is
   `@Probhat Auto-Detect Editor Phases and Prompts.md` at that root.

2. Check whether the project is scaffolded. A `package.json` with a `test` script must
   exist. If it does not, stop and report:

   > No test script found. The project has not been scaffolded yet (Phase 1 creates it).
   > Nothing to check.

   Do not scaffold the project as part of this skill — that is Phase 1 work.

3. Run the test suite. Prefer the script if one exists; otherwise run the runner directly:

   ```bash
   npm test
   ```

   If the suite is large, or you only need to confirm the converter, scope it:

   ```bash
   npm test -- convert
   npm test -- classify
   ```

   Never use `--watch` in this skill — it would hang the session.

4. Collect failures and separate them into two buckets:

   - **Mapping mismatches** — a test in `pairs.tsv` failed because `convert()` produced
     the wrong output for a key, Shift state, hasanta, or conjunct key.
   - **Code defects** — the converter crashed, threw, or produced output inconsistent
     with the mapping for reasons unrelated to the mapping itself.

5. For every mapping mismatch, report a table with: the input pair, the expected Bengali,
   the actual output, and the specific key or sequence involved.

   **Do not edit `probhat-map.json` and do not edit the failing test's expected value.**
   The mapping is ground truth supplied by the domain expert. Report the mismatch and
   let the human decide. Adjusting either side to make the test green destroys the
   signal this skill exists to produce.

   Fix code defects in the pure conversion module directly — that is in scope.

6. Also report, when the detector (Phase 2) exists, the precision/recall numbers and
   the false-positive rate on the English corpus if the phase's evaluation script exposes
   them.

7. End with a one-line verdict: `Phase N: PASS` or `Phase N: FAIL — <n> mapping
   mismatches, <n> code defects`.

## Phase boundaries

After a passing check, do **not** proceed to the next phase. Report the result and
stop — the human reviews each phase boundary before the next prompt (per the plan
document).
