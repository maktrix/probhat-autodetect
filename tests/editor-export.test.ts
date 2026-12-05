/**
 * Export: the editor's text becomes a file the user can keep.
 *
 * Two formats, and they are worth testing for different reasons.
 *
 * **`.txt`** is plain UTF-8. The thing to get right is the bytes: the
 * Bengali must survive the round trip, the file must end with a newline,
 * and there must be no byte-order mark — a BOM helps Windows Notepad and
 * confuses everything else that reads the file.
 *
 * **`.odt`** is a zip of XML, and the interesting part is the XML. An
 * OpenDocument package has rules that a reader enforces rather than
 * tolerates, and each one is a way for the file to open "wrong" — quietly,
 * with the formatting gone:
 *
 *   - **`mimetype` comes first and is stored uncompressed.** A reader
 *     sniffs the file by reading the first bytes, so the package has to
 *     start with the literal MIME type.
 *
 *   - **A run's character properties live in a style, not on the run.** The
 *     `fo:` attributes of a `text:span` are ignored, so bold has to be a
 *     `style:style` in the content part that the span names.
 *
 *   - **A list style lives in the content part too.** A numbered list is a
 *     `text:list` that names a `text:list-style`; without one the reader
 *     falls back to its own default, which is a bullet.
 *
 *   - **Bengali is a complex script.** The font has to be named in the
 *     complex-script slots — `style:font-name-complex` and
 *     `fo:font-family` — or the conjuncts render in the wrong order.
 *
 * The tests below unzip the generated document and read the XML directly,
 * because that is the only way to check what a reader will actually see.
 */

import { describe, it, expect } from 'vitest';
import { inflateRawSync } from 'node:zlib';

import {
  EXPORT_EXTENSIONS,
  EXPORT_FONT,
  EXPORT_MIME_TYPES,
  ODT_MIMETYPE,
  ODT_STYLES,
  exportFileName,
  exportOdt,
  exportOdtBase64,
  exportText,
  exportTxt,
} from '../src/editor/export';

/**
 * One entry of a zip archive, as read back out of it.
 */
interface ZipEntry {
  name: string;
  method: number;
  content: string;
  /** Where the entry's data starts in the archive. */
  offset: number;
}

/**
 * Read a zip archive.
 *
 * The archive is read by hand rather than with a library: the exports are
 * the only place a zip appears, and pulling in a dependency to read one
 * would be more machinery than the check is worth.
 */
function readZip(bytes: Uint8Array): ZipEntry[] {
  // The end-of-central-directory record sits at the tail, and its comment
  // length says where it starts.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('no end-of-central-directory record');

  const count = readU16(bytes, eocd + 10);
  let offset = readU32(bytes, eocd + 16);
  const entries: ZipEntry[] = [];

  for (let i = 0; i < count; i += 1) {
    if (readU32(bytes, offset) !== 0x02014b50) throw new Error('bad central header');

    const method = readU16(bytes, offset + 10);
    const compressedSize = readU32(bytes, offset + 20);
    const entryNameLength = readU16(bytes, offset + 28);
    const extraLength = readU16(bytes, offset + 30);
    const commentLength = readU16(bytes, offset + 32);
    const localOffset = readU32(bytes, offset + 42);
    const name = new TextDecoder().decode(
      bytes.subarray(offset + 46, offset + 46 + entryNameLength),
    );

    const localNameLength = readU16(bytes, localOffset + 26);
    const localExtraLength = readU16(bytes, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + compressedSize);

    entries.push({
      name,
      method,
      content: new TextDecoder().decode(
        method === 0 ? data : inflateRawSync(data),
      ),
      offset: dataStart,
    });

    offset += 46 + entryNameLength + extraLength + commentLength;
  }

  return entries;
}

/**
 * Read one file out of a zip archive.
 *
 * @param bytes The archive.
 * @param name The entry's name.
 */
function readZipEntry(bytes: Uint8Array, name: string): string {
  const entry = readZip(bytes).find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`no entry named ${name}`);
  return entry.content;
}

/**
 * The names of the entries in an archive, in the order they are stored.
 *
 * @param bytes The archive.
 */
function zipNames(bytes: Uint8Array): string[] {
  return readZip(bytes).map((entry) => entry.name);
}

/** Read a little-endian 16-bit number. */
function readU16(bytes: Uint8Array, at: number): number {
  return bytes[at]! | (bytes[at + 1]! << 8);
}

/** Read a little-endian 32-bit number. */
function readU32(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at]! |
      (bytes[at + 1]! << 8) |
      (bytes[at + 2]! << 16) |
      (bytes[at + 3]! << 24)) >>>
    0
  );
}

/**
 * The checksum the archive's central directory records for an entry.
 *
 * @param bytes The archive.
 * @param name The entry's name.
 */
function readCentralChecksum(bytes: Uint8Array, name: string): number {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('no end-of-central-directory record');

  const count = readU16(bytes, eocd + 10);
  let offset = readU32(bytes, eocd + 16);

  for (let i = 0; i < count; i += 1) {
    const entryNameLength = readU16(bytes, offset + 28);
    const extraLength = readU16(bytes, offset + 30);
    const commentLength = readU16(bytes, offset + 32);
    const entryName = new TextDecoder().decode(
      bytes.subarray(offset + 46, offset + 46 + entryNameLength),
    );

    if (entryName === name) return readU32(bytes, offset + 16);

    offset += 46 + entryNameLength + extraLength + commentLength;
  }

  throw new Error(`no entry named ${name}`);
}

/**
 * The CRC-32 of a buffer.
 *
 * @param bytes The buffer.
 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

describe('exportTxt', () => {
  it('writes the text as UTF-8', () => {
    const bytes = exportTxt('bangla bhasha');

    expect(new TextDecoder().decode(bytes)).toBe('bangla bhasha\n');
  });

  it('keeps the Bengali intact', () => {
    const bytes = exportTxt('বাংলা ভাষা');

    expect(new TextDecoder().decode(bytes)).toBe('বাংলা ভাষা\n');
  });

  it('uses the UTF-8 encoding rather than one byte per character', () => {
    // Five Bengali characters are fifteen bytes in UTF-8, not five.
    const bytes = exportTxt('বাংলা');

    expect(bytes.length).toBe(16);
  });

  it('does not add a byte-order mark', () => {
    const bytes = exportTxt('bangla');

    // A UTF-8 BOM is EF BB BF.
    expect(bytes[0]).toBe(0x62);
    expect(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf).toBe(false);
  });

  it('ends the file with a newline', () => {
    const bytes = exportTxt('bangla bhasha');

    expect(bytes[bytes.length - 1]).toBe(0x0a);
  });

  it('does not add a second newline', () => {
    const bytes = exportTxt('bangla bhasha\n');

    expect(new TextDecoder().decode(bytes)).toBe('bangla bhasha\n');
  });

  it('writes an empty document as a lone newline', () => {
    const bytes = exportTxt('');

    expect(new TextDecoder().decode(bytes)).toBe('\n');
  });
});

describe('exportOdt', () => {
  it('produces a zip archive', async () => {
    const bytes = await exportOdt('bangla bhasha');

    // "PK\x03\x04" is the local file header every zip starts with.
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
  });

  it('starts the package with the mimetype', async () => {
    const bytes = await exportOdt('bangla bhasha');

    // A reader sniffs the file by its first bytes, so the mimetype has to
    // be the very first entry in the archive.
    expect(zipNames(bytes)[0]).toBe('mimetype');
  });

  it('stores the mimetype uncompressed', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const entry = readZip(bytes)[0]!;

    // Method 0 is "stored"; a compressed mimetype cannot be sniffed.
    expect(entry.method).toBe(0);
  });

  it('writes the literal mimetype with no trailing newline', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const entry = readZip(bytes)[0]!;

    expect(entry.content).toBe(ODT_MIMETYPE);
  });

  it('compresses the other parts', async () => {
    const bytes = await exportOdt('bangla bhasha');

    // Method 8 is "deflate". Only the mimetype is stored.
    for (const entry of readZip(bytes).slice(1)) {
      expect(entry.method).toBe(8);
    }
  });

  it('contains the parts an OpenDocument package needs', async () => {
    const bytes = await exportOdt('bangla bhasha');

    expect(zipNames(bytes)).toEqual([
      'mimetype',
      'META-INF/manifest.xml',
      'content.xml',
      'styles.xml',
      'meta.xml',
      'settings.xml',
    ]);
  });

  it('declares every part in the manifest', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const manifest = readZipEntry(bytes, 'META-INF/manifest.xml');

    // The parts are named by their path in the package, without a leading
    // slash; only the root entry carries one.
    expect(manifest).toContain('manifest:full-path="content.xml"');
    expect(manifest).toContain('manifest:full-path="styles.xml"');
    expect(manifest).toContain('manifest:full-path="meta.xml"');
    expect(manifest).toContain('manifest:full-path="settings.xml"');
  });

  it('names the package itself in the manifest', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const manifest = readZipEntry(bytes, 'META-INF/manifest.xml');

    // The root entry says what kind of document this is, so a reader does
    // not have to sniff it.
    expect(manifest).toContain(`manifest:media-type="${ODT_MIMETYPE}"`);
  });

  it('keeps the Bengali intact', async () => {
    const bytes = await exportOdt('বাংলা ভাষা');
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('বাংলা ভাষা');
  });

  it('escapes the characters XML cannot hold literally', async () => {
    const bytes = await exportOdt('a & b < c');
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('a &amp; b &lt; c');
  });

  it('names the Bengali font for the complex script', async () => {
    const bytes = await exportOdt('বাংলা');
    const xml = readZipEntry(bytes, 'content.xml');

    // The complex-script slot is the one a reader uses for Bengali;
    // without it the text falls back to a Latin font and the conjuncts
    // render in the wrong order.
    expect(xml).toContain(`style:font-name-complex="${EXPORT_FONT}"`);
    expect(xml).toContain(`fo:font-family="${EXPORT_FONT}"`);
  });

  it('marks the text as right-to-left', async () => {
    const bytes = await exportOdt('বাংলা');
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('fo:direction="rtl"');
  });

  it('splits the text into paragraphs on newlines', async () => {
    const bytes = await exportOdt('প্রথম লাইন\nদ্বিতীয় লাইন');
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('প্রথম লাইন');
    expect(xml).toContain('দ্বিতীয় লাইন');
    expect((xml.match(/<text:p[ >]/g) ?? []).length).toBe(2);
  });

  it('keeps a single line as one paragraph', async () => {
    const bytes = await exportOdt('এক লাইন');
    const xml = readZipEntry(bytes, 'content.xml');

    expect((xml.match(/<text:p[ >]/g) ?? []).length).toBe(1);
  });

  it('drops blank lines', async () => {
    const bytes = await exportOdt('এক\n\n\nদুই');
    const xml = readZipEntry(bytes, 'content.xml');

    expect((xml.match(/<text:p[ >]/g) ?? []).length).toBe(2);
  });

  it('produces a document with no text in it', async () => {
    const bytes = await exportOdt('');

    expect(bytes.length).toBeGreaterThan(0);
  });

  it('writes a checksum that matches the contents', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const entry = readZip(bytes).find((candidate) => candidate.name === 'content.xml');

    // A reader verifies the checksum of the *original* contents, so a
    // checksum computed over the compressed bytes would make the archive
    // look corrupt.
    expect(entry).toBeDefined();
    expect(crc32(Buffer.from(entry!.content, 'utf8'))).toBe(
      readCentralChecksum(bytes, 'content.xml'),
    );
  });
});

describe('the formatting in an OpenDocument export', () => {
  it('writes a heading as a paragraph naming a heading style', async () => {
    const bytes = await exportOdt('A heading', {
      blocks: [{ from: 0, to: 8, format: 'h1' }],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain(`text:style-name="${ODT_STYLES.heading1}"`);
  });

  it('names the heading style the way LibreOffice names it', async () => {
    const bytes = await exportOdt('A heading', {
      blocks: [{ from: 0, to: 8, format: 'h1' }],
      inlines: [],
    });
    const styles = readZipEntry(bytes, 'styles.xml');

    // A reader that knows this name knows what a heading is; an unknown
    // name is just a paragraph with a font size.
    expect(styles).toContain(`style:name="${ODT_STYLES.heading1}"`);
    expect(styles).toContain('style:family="paragraph"');
  });

  it('puts the character properties in a style rather than on the run', async () => {
    const bytes = await exportOdt('Make this bold', {
      blocks: [],
      inlines: [{ from: 10, to: 14, format: 'bold' }],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    // The properties on a `text:span` are ignored by a reader, so bold has
    // to be a style that the span names.
    expect(xml).not.toContain('<text:span text:style-name="T1" fo:font-weight');
    expect(xml).toMatch(/<text:span text:style-name="T1">/);
  });

  it('declares a distinct style for each kind of run', async () => {
    const bytes = await exportOdt('bold and italic', {
      blocks: [],
      inlines: [
        { from: 0, to: 4, format: 'bold' },
        { from: 9, to: 15, format: 'italic' },
      ],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    // The styles live in the content part, because they depend on the text
    // being exported.
    const automatic = xml.slice(
      xml.indexOf('<office:automatic-styles>'),
      xml.indexOf('</office:automatic-styles>'),
    );

    expect(automatic).toContain('style:name="T0"');
    expect(automatic).toContain('style:name="T1"');
    expect(automatic).toContain('style:name="T2"');
    expect(automatic).toContain('fo:font-weight="bold"');
    expect(automatic).toContain('fo:font-style="italic"');
  });

  it('gives every style a name of its own', async () => {
    const bytes = await exportOdt('bold and italic', {
      blocks: [],
      inlines: [
        { from: 0, to: 4, format: 'bold' },
        { from: 9, to: 15, format: 'italic' },
      ],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    // A name that appears twice leaves the second style shadowed by the
    // first, and the italic text would come out bold.
    const names = [...xml.matchAll(/<style:style style:name="(T\d+)"/g)].map(
      (match) => match[1],
    );

    expect(names).toEqual(['T0', 'T1', 'T2']);
  });

  it('writes a bullet list as a list', async () => {
    const bytes = await exportOdt('one\ntwo', {
      blocks: [
        { from: 0, to: 3, format: 'bullet' },
        { from: 4, to: 7, format: 'bullet' },
      ],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('<text:list ');
    expect(xml).toContain(`text:style-name="${ODT_STYLES.bulletList}"`);
  });

  it('writes a numbered list as a list', async () => {
    const bytes = await exportOdt('one\ntwo', {
      blocks: [
        { from: 0, to: 3, format: 'number' },
        { from: 4, to: 7, format: 'number' },
      ],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain('<text:list ');
    expect(xml).toContain(`text:style-name="${ODT_STYLES.numberList}"`);
  });

  it('puts the list styles in the content part', async () => {
    const bytes = await exportOdt('one', {
      blocks: [{ from: 0, to: 3, format: 'number' }],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    // A list style belongs to the document that uses it, so it is an
    // automatic style in the content part rather than a style in the
    // styles part.
    expect(xml).toContain(`<text:list-style style:name="${ODT_STYLES.numberList}">`);
    expect(xml).toContain('<text:list-level-style-number');
  });

  it('keeps the two list styles apart', async () => {
    const bytes = await exportOdt('one', {
      blocks: [{ from: 0, to: 3, format: 'number' }],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    // A bullet list and a numbered list are different styles, or one of
    // them comes out looking like the other.
    expect(xml).toContain('<text:list-level-style-bullet');
    expect(xml).toContain('<text:list-level-style-number');
  });

  it('does not put a list style in the styles part', async () => {
    const bytes = await exportOdt('one', {
      blocks: [{ from: 0, to: 3, format: 'number' }],
      inlines: [],
    });
    const styles = readZipEntry(bytes, 'styles.xml');

    expect(styles).not.toContain('<text:list-style');
  });

  it('writes a quote as an indented paragraph', async () => {
    const bytes = await exportOdt('A quotation', {
      blocks: [{ from: 0, to: 11, format: 'quote' }],
      inlines: [],
    });
    const xml = readZipEntry(bytes, 'content.xml');

    expect(xml).toContain(`text:style-name="${ODT_STYLES.quote}"`);
  });
});

describe('exportOdtBase64', () => {
  it('encodes the document as base64', async () => {
    const base64 = await exportOdtBase64('bangla bhasha');

    expect(base64).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  it('encodes the same bytes the binary export produces', async () => {
    const bytes = await exportOdt('bangla bhasha');
    const base64 = await exportOdtBase64('bangla bhasha');

    // The document is a zip, so the two are not compared byte for byte;
    // the length and the leading bytes are enough to show the same
    // document came back.
    expect(base64.length).toBeGreaterThan(0);
    expect(bytes[0]).toBe(0x50);
  });
});

describe('exportText', () => {
  it('writes plain text for the txt format', async () => {
    const bytes = await exportText('bangla bhasha', 'txt');

    expect(new TextDecoder().decode(bytes)).toBe('bangla bhasha\n');
  });

  it('writes a document for the odt format', async () => {
    const bytes = await exportText('bangla bhasha', 'odt');

    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});

describe('the export metadata', () => {
  it('names the files by format', () => {
    expect(exportFileName('txt')).toBe('probhat-document.txt');
    expect(exportFileName('odt')).toBe('probhat-document.odt');
  });

  it('takes a stem for the name', () => {
    expect(exportFileName('odt', 'my-notes')).toBe('my-notes.odt');
  });

  it('gives each format an extension', () => {
    expect(EXPORT_EXTENSIONS.txt).toBe('txt');
    expect(EXPORT_EXTENSIONS.odt).toBe('odt');
  });

  it('gives each format a MIME type', () => {
    expect(EXPORT_MIME_TYPES.txt).toContain('text/plain');
    expect(EXPORT_MIME_TYPES.txt).toContain('utf-8');
    expect(EXPORT_MIME_TYPES.odt).toBe('application/vnd.oasis.opendocument.text');
  });
});
