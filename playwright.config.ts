import { defineConfig, devices } from '@playwright/test';

/**
 * The browser tests drive the real editor in a real browser.
 *
 * The editor is a single-page app with no server behind it, so the tests
 * run against the Vite dev server rather than against a preview build: the
 * dev server is the one that is already used by hand, and it serves the
 * source as it is written. The dev server is started by Playwright itself
 * and stopped when the run finishes, so a test run needs nothing running
 * beforehand.
 */
export default defineConfig({
  testDir: './e2e',
  // The editor's wordlists are over a megabyte each and the page waits for
  // them before it is ready, so the first page load is slow.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'list' : [['list']],

  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    // The export buttons offer a file as a download, so the browser has to
    // be allowed to download it.
    acceptDownloads: true,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
