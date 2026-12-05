import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';

/**
 * The standalone build, opened straight from disk.
 *
 * The guide tells users to download one file and double-click it, so that
 * is exactly what this checks: `file://` and nothing else — no server, no
 * network, no assets beside the file.
 */
test('the standalone file works opened straight from disk', async ({ page }) => {
  const file = resolve(
    import.meta.dirname,
    '..',
    'dist-single',
    'index.html',
  );

  await page.goto(pathToFileURL(file).href);

  // The wordlists are inlined in this build, so the editor is ready without
  // fetching anything.
  await expect(page.locator('#status')).toHaveText('Ready.', {
    timeout: 45_000,
  });

  await page.locator('.cm-content').click();
  await page.keyboard.type('baLla BaSa ');

  await expect(page.locator('.cm-content')).toContainText('বাংলা');
  await expect(page.locator('.cm-content')).toContainText('ভাষা');
});

test('the standalone file can export an .odt', async ({ page }) => {
  const file = resolve(
    import.meta.dirname,
    '..',
    'dist-single',
    'index.html',
  );

  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('#status')).toHaveText('Ready.', {
    timeout: 45_000,
  });

  await page.locator('.cm-content').click();
  await page.keyboard.type('baLla BaSa ');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.toolbar__export-odt').click(),
  ]);

  expect(download.suggestedFilename()).toBe('probhat-document.odt');

  const path = await download.path();
  const bytes = await readFile(path!);

  // The first entry must be `mimetype`, stored uncompressed — a reader
  // sniffs the file by its first bytes.
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  expect(bytes.readUInt16LE(8)).toBe(0);
  expect(bytes.subarray(30, 30 + 8).toString('utf8')).toBe('mimetype');
});
