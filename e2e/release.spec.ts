import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

/**
 * The file a user actually downloads from the release page.
 *
 * The release asset is built by the workflow, not by a local `npm run
 * build:single`, so this checks the artefact itself: the same bytes every
 * user gets, opened the way the guide tells them to open it.
 *
 * The file is fetched once and kept for the run. It is skipped when the
 * network is not available, since the release only exists after a tag.
 */
const ASSET_URL =
  'https://github.com/maktrix/probhat-autodetect/releases/latest/download/probhat-editor.html';

const DOWNLOADED = resolve(
  import.meta.dirname,
  '..',
  '.tmp',
  'probhat-editor.html',
);

test('the released file works when downloaded and opened from disk', async ({
  page,
}) => {
  test.skip(
    !process.env.PLAYWRIGHT_CHECK_RELEASE,
    'set PLAYWRIGHT_CHECK_RELEASE=1 to fetch the published release asset',
  );

  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(resolve(import.meta.dirname, '..', '.tmp'), { recursive: true });

  const response = await fetch(ASSET_URL, { redirect: 'follow' });
  expect(response.ok, `the release asset downloads`).toBe(true);
  await writeFile(DOWNLOADED, Buffer.from(await response.arrayBuffer()));

  await page.goto(pathToFileURL(DOWNLOADED).href);

  await expect(page.locator('#status')).toHaveText('Ready.', {
    timeout: 45_000,
  });

  await page.locator('.cm-content').click();
  await page.keyboard.type('baLla BaSa ');

  await expect(page.locator('.cm-content')).toContainText('বাংলা');
  await expect(page.locator('.cm-content')).toContainText('ভাষা');
});
