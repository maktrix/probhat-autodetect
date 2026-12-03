/**
 * Export: turning the editor's text into a file the user can keep.
 *
 * Pure: no DOM, no network, no editor state. The functions here build the
 * bytes of a file and hand them back; downloading them is somebody else's
 * job.
 *
 * Two formats:
 *
 *   - **`.txt`** — plain UTF-8. The simplest thing that can hold Bengali, and
 *     the one every other program can read.
 *   - **`.docx`** — a Word document, built with the `docx` library. Bengali
 *     is a complex script, so Word needs to be told which font to use for it
 *     and that the text is right-to-left-shaped rather than left-to-right;
 *     without those hints Word renders the conjuncts in the wrong order.
 *
 * The `.docx` font hints are the reason this is not just "wrap the text in a
 * paragraph". A `TextRun` carries a `font` for the Latin text and a separate
 * complex-script font for the Bengali, and a paragraph carries the bidi
 * setting that makes the Arabic-shaping algorithm apply.
 *
 * The `docx` library is loaded with a *dynamic* import, so the bundler splits
 * it into its own chunk. It is a large library and most visits never export a
 * `.docx`, so there is no reason to make every visitor download it; the chunk
 * is fetched the first time the user asks for a Word document.
 */

import type { Paragraph as DocxParagraph } from 'docx';

/**
 * The formats the editor can export to.
 */
export type ExportFormat = 'txt' | 'docx';

/**
 * The MIME type each format is served as.
 */
export const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  txt: 'text/plain;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * The file extension each format uses.
 */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  txt: 'txt',
  docx: 'docx',
};

/**
 * The font the exported document asks for.
 *
 * Noto Sans Bengali is the font the editor already self-hosts, so the
 * exported document matches what the user was looking at.
 */
export const EXPORT_FONT = 'Noto Sans Bengali';

/**
 * The font the exported document asks for, per script.
 *
 * Word picks the font by script rather than by codepoint, so the
 * complex-script slot (`cs`) is the one that matters for Bengali. Without
 * it the text falls back to a Latin font and the conjuncts render in the
 * wrong order.
 */
const EXPORT_FONTS = {
  ascii: EXPORT_FONT,
  hAnsi: EXPORT_FONT,
  eastAsia: EXPORT_FONT,
  cs: EXPORT_FONT,
} as const;

/**
 * The font size, in half-points. 24 is 12pt.
 */
const EXPORT_FONT_SIZE = 24;

/**
 * Build a plain-text export.
 *
 * The text is written as it stands, with a trailing newline so the file
 * ends the way a text file is expected to. A UTF-8 BOM is *not* added: it
 * helps Windows Notepad and confuses everything else.
 *
 * @param text The document text.
 */
export function exportTxt(text: string): Uint8Array {
  const body = text.endsWith('\n') ? text : `${text}\n`;
  return new TextEncoder().encode(body);
}

/**
 * Build a `.docx` export.
 *
 * The text is split on blank lines into paragraphs, so the document's
 * structure survives the trip. Each paragraph holds one run, and the run
 * carries both the Latin font and the complex-script font, because Bengali
 * is a complex script and Word picks the font by script, not by codepoint.
 *
 * @param text The document text.
 */
export async function exportDocx(text: string): Promise<Uint8Array> {
  const paragraphs = splitParagraphs(text);

  // The library is fetched here rather than at the top of the module, so the
  // bundler keeps it out of the main chunk.
  const { Document, Packer, Paragraph, TextRun } = await import('docx');

  const document = new Document({
    creator: 'Probhat Auto-Detect Editor',
    title: 'Probhat Editor document',
    description: 'Exported from the Probhat Auto-Detect Editor.',
    styles: {
      default: {
        document: {
          run: {
            // The font is set for every script. Word picks the font by
            // script rather than by codepoint, so the complex-script slot
            // is the one that matters for Bengali.
            font: EXPORT_FONTS,
            size: EXPORT_FONT_SIZE,
            // The complex-script size is set separately, because Word keeps
            // its own scale for complex scripts and would otherwise render
            // the Bengali at a different size from the Latin.
            sizeComplexScript: EXPORT_FONT_SIZE,
          },
        },
      },
    },
    sections: [
      {
        properties: {},
        children: paragraphs.map((line) => makeParagraph(Paragraph, TextRun, line)),
      },
    ],
  });

  const buffer = await Packer.toBuffer(document);
  return new Uint8Array(buffer);
}

/**
 * Export in the requested format.
 *
 * @param text The document text.
 * @param format The format to export to.
 */
export async function exportText(text: string, format: ExportFormat): Promise<Uint8Array> {
  if (format === 'docx') return exportDocx(text);
  return exportTxt(text);
}

/**
 * Build a `.docx` export as a base64 string.
 *
 * The `docx` library's packer has its own base64 output, and this is a thin
 * wrapper that returns the same thing without pulling in another import.
 *
 * @param text The document text.
 */
export async function exportDocxBase64(text: string): Promise<string> {
  const buffer = await exportDocx(text);
  return bytesToBase64(buffer);
}

/**
 * Split the document text into paragraphs.
 *
 * A blank line separates paragraphs. Runs of blank lines collapse, and a
 * trailing blank line does not produce an empty last paragraph.
 */
function splitParagraphs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Build one paragraph, carrying the fonts and the bidi setting.
 *
 * The `docx` constructors are passed in rather than imported here, so this
 * module holds no static reference to the library and the bundler can split
 * it out.
 *
 * @param Paragraph The library's `Paragraph` constructor.
 * @param TextRun The library's `TextRun` constructor.
 * @param text The paragraph's text.
 */
function makeParagraph(
  Paragraph: typeof import('docx').Paragraph,
  TextRun: typeof import('docx').TextRun,
  text: string,
): DocxParagraph {
  return new Paragraph({
    // Bengali runs right to left within its own script even though the
    // document as a whole is left-to-right.
    bidirectional: true,
    children: [
      new TextRun({
        text,
        font: EXPORT_FONTS,
        size: EXPORT_FONT_SIZE,
        sizeComplexScript: EXPORT_FONT_SIZE,
        rightToLeft: true,
      }),
    ],
  });
}

/**
 * Encode bytes as base64.
 *
 * `btoa` is not available outside the browser and `Buffer` is not available
 * in the browser, so the conversion is done by hand rather than by asking
 * which environment we are in.
 */
function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';

  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];

    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? '=' : alphabet[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? '=' : alphabet[b2 & 0x3f];
  }

  return out;
}

/**
 * A file name to offer for an export.
 *
 * @param format The format being exported.
 * @param base The stem of the name.
 */
export function exportFileName(format: ExportFormat, base = 'probhat-document'): string {
  return `${base}.${EXPORT_EXTENSIONS[format]}`;
}
