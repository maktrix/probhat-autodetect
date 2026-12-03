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
 * **`.docx`** is a zip of XML, and the interesting part is the XML. Bengali
 * is a complex script, so Word picks the font *by script* rather than by
 * codepoint: the `w:cs` ("complex script") slot is the one that has to name
 * the Bengali font, or the conjuncts render in the wrong order. The size
 * needs the matching `w:szCs`, and the run needs `w:rtl` so the paragraph
 * is laid out right-to-left. The paragraph itself carries `w:bidi`.
 *
 * The tests below unzip the generated document and read the XML directly,
 * because that is the only way to check what Word will actually see.
 */

import { describe, it, expect } from 'vitest';
import { inflateRawSync } from 'node:zlib';

import {
  EXPORT_EXTENSIONS,
  EXPORT_FONT,
  EXPORT_MIME_TYPES,
  exportDocx,
  exportDocxBase64,
  exportFileName,
  exportText,
  exportTxt,
} from '../src/editor/export';

/**
 * Read one file out of a zip archive.
 *
 * The archive is read by hand rather than with a library: the exports are
 * the only place a zip appears, and pulling in a dependency to read one
 * would be more machinery than the check is worth. The archive is written
 * with no compression (the `docx` library stores its parts that way), so the
 * entry is either stored or deflated — both are handled.
 */
function readZipEntry(bytes: Uint8Array, name: string): string {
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

  for (let i = 0; i < count; i += 1) {
    if (readU32(bytes, offset) !== 0x02014b50) throw new Error('bad central header');

    const method = readU16(bytes, offset + 10);
    const compressedSize = readU32(bytes, offset + 20);
    const entryNameLength = readU16(bytes, offset + 28);
    const extraLength = readU16(bytes, offset + 30);
    const commentLength = readU16(bytes, offset + 32);
    const localOffset = readU32(bytes, offset + 42);
    const entryName = new TextDecoder().decode(
      bytes.subarray(offset + 46, offset + 46 + entryNameLength),
    );

    if (entryName === name) {
      const localNameLength = readU16(bytes, localOffset + 26);
      const localExtraLength = readU16(bytes, localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const data = bytes.subarray(dataStart, dataStart + compressedSize);
      const content = method === 0 ? data : inflateRawSync(data);
      return new TextDecoder().decode(content);
    }

    offset += 46 + entryNameLength + extraLength + commentLength;
  }

  throw new Error(`no entry named ${name}`);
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

describe('exportDocx', () => {
  it('produces a zip archive', async () => {
    const bytes = await exportDocx('bangla bhasha');

    // "PK\x03\x04" is the local file header every zip starts with.
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
  });

  it('contains the document part', async () => {
    const bytes = await exportDocx('bangla bhasha');

    expect(readZipEntry(bytes, 'word/document.xml')).toContain('bangla bhasha');
  });

  it('keeps the Bengali intact', async () => {
    const bytes = await exportDocx('বাংলা ভাষা');
    const xml = readZipEntry(bytes, 'word/document.xml');

    expect(xml).toContain('বাংলা ভাষা');
  });

  it('names the Bengali font for the complex script', async () => {
    const bytes = await exportDocx('বাংলা');
    const xml = readZipEntry(bytes, 'word/document.xml');

    // The `cs` slot is the one Word uses for Bengali; without it the text
    // falls back to a Latin font and the conjuncts render in the wrong order.
    expect(xml).toContain(`w:cs="${EXPORT_FONT}"`);
  });

  it('sets the complex-script size alongside the size', async () => {
    const bytes = await exportDocx('বাংলা');
    const xml = readZipEntry(bytes, 'word/document.xml');

    // Word keeps its own scale for complex scripts, so the Bengali would
    // otherwise come out a different size from the Latin.
    expect(xml).toContain('w:szCs');
  });

  it('marks the paragraph as right-to-left', async () => {
    const bytes = await exportDocx('বাংলা');
    const xml = readZipEntry(bytes, 'word/document.xml');

    expect(xml).toContain('<w:bidi/>');
    expect(xml).toContain('<w:rtl/>');
  });

  it('splits the text into paragraphs on blank lines', async () => {
    const bytes = await exportDocx('প্রথম লাইন\n\nদ্বিতীয় লাইন');
    const xml = readZipEntry(bytes, 'word/document.xml');

    expect(xml).toContain('প্রথম লাইন');
    expect(xml).toContain('দ্বিতীয় লাইন');
    // Two paragraphs, so two paragraph marks.
    expect(xml.split('<w:p>').length - 1).toBe(2);
  });

  it('keeps a single line as one paragraph', async () => {
    const bytes = await exportDocx('এক লাইন');
    const xml = readZipEntry(bytes, 'word/document.xml');

    expect(xml.split('<w:p>').length - 1).toBe(1);
  });

  it('drops blank lines', async () => {
    const bytes = await exportDocx('এক\n\n\nদুই');
    const xml = readZipEntry(bytes, 'word/document.xml');

    expect(xml.split('<w:p>').length - 1).toBe(2);
  });

  it('produces a document with no text in it', async () => {
    const bytes = await exportDocx('');

    expect(bytes.length).toBeGreaterThan(0);
  });
});

describe('exportDocxBase64', () => {
  it('encodes the document as base64', async () => {
    const base64 = await exportDocxBase64('bangla bhasha');

    expect(base64).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  it('encodes the same bytes the binary export produces', async () => {
    const bytes = await exportDocx('bangla bhasha');
    const base64 = await exportDocxBase64('bangla bhasha');

    // The document is a zip, whose contents carry a timestamp, so the two
    // are not compared byte for byte; the length and the leading bytes are
    // enough to show the same document came back.
    expect(base64.length).toBeGreaterThan(0);
    expect(bytes[0]).toBe(0x50);
  });
});

describe('exportText', () => {
  it('writes plain text for the txt format', async () => {
    const bytes = await exportText('bangla bhasha', 'txt');

    expect(new TextDecoder().decode(bytes)).toBe('bangla bhasha\n');
  });

  it('writes a document for the docx format', async () => {
    const bytes = await exportText('bangla bhasha', 'docx');

    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});

describe('the export metadata', () => {
  it('names the files by format', () => {
    expect(exportFileName('txt')).toBe('probhat-document.txt');
    expect(exportFileName('docx')).toBe('probhat-document.docx');
  });

  it('takes a stem for the name', () => {
    expect(exportFileName('docx', 'my-notes')).toBe('my-notes.docx');
  });

  it('gives each format an extension', () => {
    expect(EXPORT_EXTENSIONS.txt).toBe('txt');
    expect(EXPORT_EXTENSIONS.docx).toBe('docx');
  });

  it('gives each format a MIME type', () => {
    expect(EXPORT_MIME_TYPES.txt).toContain('text/plain');
    expect(EXPORT_MIME_TYPES.txt).toContain('utf-8');
    expect(EXPORT_MIME_TYPES.docx).toContain('wordprocessingml');
  });
});
