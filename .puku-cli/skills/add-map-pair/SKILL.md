---
name: add-map-pair
description: Add a new Probhat mapping entry together with its paired test row, without altering any existing key. Use when the human supplies a new key, hasanta/conjunct rule, or Bengali word to add to the Probhat layout.
---

# Add a Probhat mapping pair

Adds one new mapping entry and its matching test row, leaving every existing key
untouched.

## Inputs

The human should supply, per new entry:

- the English-keyboard key and its Shift state (e.g. `k`, `K`)
- the Bengali output it produces (including hasanta and conjunct keys)
- a real-world example pair: the Probhat-on-English-keyboard text and its correct Bengali

If any of these is missing, ask for it before editing anything. Do not guess a
Bengali mapping — the map is ground truth, and a wrong guess is worse than a missing
entry because it silently corrupts real conversions.

## Steps

1. Locate the mapping file (typically `probhat-map.json`) and the paired test data
   (typically `pairs.tsv`). Read both before editing. If they do not exist yet, stop and
   report that Phase 0 has not been prepared — do not create them.

2. Check whether the key already exists in the mapping. If it does, this is a
   **conflict, not an addition**:

   - If the new output is identical, there is nothing to do — report that the key is
     already mapped identically.
   - If the outputs differ, stop and report the conflict with both values. **Never
     overwrite an existing mapping entry.** A differing value for an existing key means
     one of the two is wrong, and only the human knows which.

3. Add the new entry to the mapping, preserving the file's existing key order, JSON
   formatting, and indentation. Do not reformat unrelated entries.

4. Add the paired row to the test data in the same format as the existing rows, with the
   same field separator and column order. Do not reorder or reformat existing rows.

5. Run the test suite to confirm the new pair passes and nothing regressed:

   ```bash
   npm test
   ```

   If the new pair fails, do **not** adjust the mapping to force a pass — report the
   expected vs actual output and the key involved, and let the human decide.

6. Report back:
   - the key and Shift state added
   - the Bengali output it now maps to
   - the test row added
   - confirmation that the full suite still passes, or the list of mismatches if not

## Rules

- `probhat-map.json` is ground truth. New entries are added on the human's instruction
  only; existing entries are never modified.
- Keep the file's formatting byte-consistent with its neighbours so diffs stay reviewable.
