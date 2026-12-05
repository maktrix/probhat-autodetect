import { defineConfig } from 'vitest/config';

/**
 * The unit tests.
 *
 * Vitest and Playwright both look for `*.test.ts`, so without this the two
 * runners would fight over the same files — and Playwright's `test` is not
 * Vitest's `test`. The unit tests live in `tests/`; the browser tests live
 * in `e2e/` and are run by Playwright.
 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**', 'dist-single/**', 'e2e/**'],
  },
});
