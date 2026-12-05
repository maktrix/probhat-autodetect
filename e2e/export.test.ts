import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';

/**
 * A minimal zip reader, enough to check an exported document.
 *
 * The export writes the package by hand, so the test reads it back by hand
 * too — the same way a reader would. The point is to check the bytes that
 * come out of the browser, not to re-use the project's own writer.
 */
interface ZipEntry {
  name: string;
  method: number;
  content: Buffer;
}

/**
 * Read the central directory of a zip archive.
 *
 * @param bytes The archive.
 */
function readZip(bytes: Buffer): ZipEntry[] {
  // The end-of-central-directory record sits at the tail, within the last
  // 64 KiB, and carries the directory's offset.
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);

  const count = bytes.readUInt16LE(eocd + 10);
  let offset = bytes.readUInt32LE(eocd + 16);

  const entries: ZipEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);

    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString('utf8');

    // The local header repeats the name and extra field, and its lengths can
    // differ from the central directory's, so the payload's real start has
    // to be read from the local header rather than assumed.
    expect(bytes.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;

    entries.push({
      name,
      method,
      content: bytes.subarray(start, start + compressedSize),
    });

    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

/**
 * Inflate a deflated zip entry.
 *
 * @param bytes The compressed data.
 */
async function inflate(bytes: Buffer): Promise<Buffer> {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return Buffer.from(await new Response(stream).arrayBuffer());
}

/**
 * Read an entry's contents as text, inflating it when needed.
 *
 * @param entries The archive's entries.
 * @param name The entry's name.
 */
async function readText(
  entries: ZipEntry[],
  name: string,
): Promise<string> {
  const entry = entries.find((candidate) => candidate.name === name);
  expect(entry, `the archive has an entry called ${name}`).toBeDefined();
  const content =
    entry!.method === 0 ? entry!.content : await inflate(entry!.content);
  return content.toString('utf8');
}

/**
 * Open the editor and wait until it is ready.
 *
 * The editor loads its wordlists in the background, and until they arrive
 * it refuses to convert. The status line says so, so the test waits for
 * that line rather than for an arbitrary delay.
 *
 * @param page The page.
 */
async function openEditor(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#status')).toHaveText('Ready.', {
    timeout: 45_000,
  });
  await expect(page.locator('.cm-content')).toBeVisible();
}

test.describe('the editor in a browser', () => {
  test('converts Probhat Bangla as a word is finished', async ({ page }) => {
    await openEditor(page);

    await page.locator('.cm-content').click();
    await page.keyboard.type('baLla BaSa ');

    // The converter works on the word that has just been finished, so the
    // Bengali only appears after the space.
    await expect(page.locator('.cm-content')).toContainText('বাংলা');
    await expect(page.locator('.cm-content')).toContainText('ভাষা');

    // And the Latin spelling is gone: the text is not left as well.
    await expect(page.locator('.cm-content')).not.toContainText('baLla');
  });

  test('the Export .odt button downloads a valid ODT', async ({ page }) => {
    await openEditor(page);

    await page.locator('.cm-content').click();
    await page.keyboard.type('baLla BaSa ');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.toolbar__export-odt').click(),
    ]);

    expect(download.suggestedFilename()).toBe('probhat-document.odt');

    const path = await download.path();
    expect(path).toBeTruthy();

    const bytes = await readFile(path!);
    const entries = readZip(bytes);

    // The first entry must be `mimetype`, stored uncompressed — a reader
    // sniffs the file by its first bytes.
    const first = entries[0];
    expect(first).toBeDefined();
    expect(first!.name).toBe('mimetype');
    expect(first!.method).toBe(0);
    expect(first!.content.toString('utf8')).toBe(
      'application/vnd.oasis.opendocument.text',
    );

    // The rest of the package.
    expect(entries.map((entry) => entry.name)).toEqual(
      expect.arrayContaining([
        'META-INF/manifest.xml',
        'content.xml',
        'styles.xml',
        'meta.xml',
        'settings.xml',
      ]),
    );

    const content = await readText(entries, 'content.xml');
    expect(content).toContain('বাংলা');
    expect(content).toContain('ভাষা');
  });

  test('the Export .txt button downloads plain text', async ({ page }) => {
    await openEditor(page);

    await page.locator('.cm-content').click();
    await page.keyboard.type('baLla BaSa ');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.toolbar__export-txt').click(),
    ]);

    expect(download.suggestedFilename()).toBe('probhat-document.txt');

    const path = await download.path();
    const text = await readFile(path!, 'utf8');
    expect(text).toContain('বাংলা');
    expect(text).toContain('ভাষা');
  });

  test('Ctrl+S exports the .odt', async ({ page }) => {
    await openEditor(page);

    await page.locator('.cm-content').click();
    await page.keyboard.type('baLla BaSa ');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Control+s'),
    ]);

    expect(download.suggestedFilename()).toBe('probhat-document.odt');
  });
});
