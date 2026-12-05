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
 *   - **`.odt`** — an OpenDocument Text file, the format LibreOffice, OpenOffice
 *     and Word all read. Bengali is a complex script, so the document names
 *     the Bengali font in the *complex-script* slot (`style:font-name-complex`
 *     and `fo:font-family`) rather than the Latin one, and marks the text
 *     right-to-left (`fo:direction`). Without those hints the conjuncts render
 *     in the wrong order.
 *
 * ## Why ODT and not DOCX
 *
 * ODT is the OpenDocument format that LibreOffice — the office suite this
 * editor is written for — reads and writes natively, so the exported file
 * opens in exactly the program the user has. Word opens it too, through its
 * own OpenDocument filter.
 *
 * The other reason is size. A DOCX has to be built by a library that knows
 * how to write the WordprocessingML schema, and that library is large enough
 * to dominate the application's bundle even though most visits never export a
 * document. An ODT is a zip of a handful of XML parts, and the zip can be
 * written in about a hundred lines — so the export carries no dependency at
 * all, and nothing is downloaded until the user asks for a file.
 *
 * ## The package
 *
 * An ODT is a zip with a fixed layout:
 *
 *   - **`mimetype`** — the media type, stored *uncompressed* as the *first*
 *     entry, so a reader can identify the file without unzipping it.
 *   - **`META-INF/manifest.xml`** — what the package holds.
 *   - **`content.xml`** — the document itself.
 *   - **`styles.xml`** — the named styles the content refers to.
 *   - **`meta.xml`** and **`settings.xml`** — the document's metadata and the
 *     editor's view settings.
 *
 * The styles live in `styles.xml` and the content refers to them by name, so
 * a heading in the editor becomes a paragraph in the document whose
 * `text:style-name` names the `Heading_20_1` style — which is the same name
 * LibreOffice itself uses, so the exported file opens with real headings
 * rather than with paragraphs that merely look like headings.
 *
 * Two kinds of style do *not* live there. A run's character properties — the
 * bold, the italic — and a list's numbering belong to the document that uses
 * them, so they are *automatic* styles in `content.xml`, and the runs and
 * lists name them. A reader ignores character properties written on a run
 * itself, and a list with no style of its own falls back to the reader's
 * default, which is a bullet.
 */

import {
  type BlockFormat,
  type DocumentFormats,
  type InlineFormat,
} from './formatting';

/**
 * The formats the editor can export to.
 */
export type ExportFormat = 'txt' | 'odt';

/**
 * The MIME type each format is served as.
 */
export const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  txt: 'text/plain;charset=utf-8',
  odt: 'application/vnd.oasis.opendocument.text',
};

/**
 * The file extension each format uses.
 */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  txt: 'txt',
  odt: 'odt',
};

/**
 * The font the exported document asks for.
 *
 * Noto Sans Bengali is the font the editor already self-hosts, so the
 * exported document matches what the user was looking at.
 */
export const EXPORT_FONT = 'Noto Sans Bengali';

/**
 * The media type an ODT package declares.
 *
 * The `mimetype` part holds this string exactly, with no trailing newline —
 * anything else and LibreOffice declines the file.
 */
export const ODT_MIMETYPE = 'application/vnd.oasis.opendocument.text';

/**
 * The style names the content refers to.
 *
 * The heading, quote and list-item names are the ones LibreOffice uses for
 * its own built-in styles, so the exported file opens with genuine headings
 * and genuine lists rather than with paragraphs that merely look like them.
 *
 * The two list styles are named differently on purpose. A name that collides
 * with one of the reader's own styles — `List_20_Bullet`, say — loses to it,
 * and the list would come out with the reader's numbering instead of ours.
 */
export const ODT_STYLES = {
  heading1: 'Heading_20_1',
  heading2: 'Heading_20_2',
  heading3: 'Heading_20_3',
  quote: 'Quotations',
  listItem: 'List_20_Item',
  bulletList: 'Probhat_20_Bullet_20_List',
  numberList: 'Probhat_20_Numbered_20_List',
} as const;

/**
 * The font size, in points. 12 is the editor's own size.
 */
const EXPORT_FONT_SIZE = 12;

/**
 * The indent a quoted paragraph carries, in centimetres. 0.5cm is half an inch.
 */
const QUOTE_INDENT = '0.5cm';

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
 * Build an `.odt` export.
 *
 * The text is split into paragraphs on its newlines, so the document's
 * structure survives the trip. Each paragraph holds one or more runs, and a
 * run carries the fonts for both the Latin text and the complex-script
 * Bengali, because OpenDocument picks the font by script, not by codepoint.
 *
 * @param text The document text.
 * @param formats The document's formatting. Defaults to none.
 */
export async function exportOdt(
  text: string,
  formats: DocumentFormats = { blocks: [], inlines: [] },
): Promise<Uint8Array> {
  const paragraphs = splitParagraphs(text);
  const parts: { name: string; original: Uint8Array; store?: boolean }[] = [
    // The mimetype part must come first and must be stored, not deflated.
    { name: 'mimetype', original: new TextEncoder().encode(ODT_MIMETYPE), store: true },
    { name: 'META-INF/manifest.xml', original: encodeXml(manifestXml()) },
    { name: 'content.xml', original: encodeXml(contentXml(paragraphs, formats)) },
    { name: 'styles.xml', original: encodeXml(stylesXml()) },
    { name: 'meta.xml', original: encodeXml(metaXml()) },
    { name: 'settings.xml', original: encodeXml(settingsXml()) },
  ];

  // The compression is asynchronous, so the parts are compressed first and
  // the archive is built from the results.
  const entries: ZipEntry[] = [];
  for (const part of parts) {
    if (part.store === true) {
      entries.push({ ...part, data: part.original });
      continue;
    }
    entries.push({ ...part, data: await deflateRaw(part.original) });
  }

  return buildZip(entries);
}

/**
 * Export in the requested format.
 *
 * @param text The document text.
 * @param format The format to export to.
 * @param formats The document's formatting. Only the `.odt` format uses it.
 */
export async function exportText(
  text: string,
  format: ExportFormat,
  formats?: DocumentFormats,
): Promise<Uint8Array> {
  if (format === 'odt') return exportOdt(text, formats);
  return exportTxt(text);
}

/**
 * Build an `.odt` export as a base64 string.
 *
 * @param text The document text.
 * @param formats The document's formatting.
 */
export async function exportOdtBase64(
  text: string,
  formats?: DocumentFormats,
): Promise<string> {
  const buffer = await exportOdt(text, formats);
  return bytesToBase64(buffer);
}

/**
 * A paragraph of the document, with the offset it starts at.
 *
 * The offset matters: the formatting is stored against the document's
 * offsets, so a paragraph has to know where in the document it sits before
 * it can ask what format it carries.
 */
interface DocumentParagraph {
  /** The paragraph's text, with its surrounding whitespace trimmed. */
  text: string;
  /** The offset in the document where the trimmed text starts. */
  offset: number;
}

/**
 * Split the document text into paragraphs.
 *
 * A newline separates paragraphs, and a blank line produces no paragraph at
 * all — so the blank lines the user left in the editor do not become empty
 * paragraphs in the document.
 *
 * @param text The document text.
 */
function splitParagraphs(text: string): DocumentParagraph[] {
  const paragraphs: DocumentParagraph[] = [];
  let offset = 0;

  for (const line of text.split(/\r?\n/)) {
    const leading = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (trimmed.length > 0) {
      paragraphs.push({ text: trimmed, offset: offset + leading });
    }

    offset += line.length + 1;
  }

  return paragraphs;
}

/**
 * The block format of the paragraph that starts at `offset`.
 *
 * @param formats The document's formatting.
 * @param offset The paragraph's start offset.
 */
function blockFormatAt(formats: DocumentFormats, offset: number): BlockFormat {
  for (const range of formats.blocks) {
    if (offset >= range.from && offset <= range.to) return range.format;
  }
  return 'paragraph';
}

/**
 * The style name a block format asks for.
 *
 * A paragraph and a list item have no style of their own: the list carries
 * its list-ness in the list structure rather than in the paragraph style, so
 * the two list formats both map onto the same list item style.
 *
 * @param format The block format.
 */
function styleNameFor(format: BlockFormat): string | null {
  switch (format) {
    case 'h1':
      return ODT_STYLES.heading1;
    case 'h2':
      return ODT_STYLES.heading2;
    case 'h3':
      return ODT_STYLES.heading3;
    case 'quote':
      return ODT_STYLES.quote;
    case 'bullet':
    case 'number':
      return ODT_STYLES.listItem;
    case 'paragraph':
    default:
      return null;
  }
}

// --- The XML parts --------------------------------------------------------

/**
 * The manifest: what the package holds.
 *
 * Every part has to be listed here, with its media type, or LibreOffice
 * treats the package as incomplete.
 */
function manifestXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">' +
    '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>' +
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>' +
    '</manifest:manifest>'
  );
}

/**
 * The document's metadata.
 */
function metaXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" ' +
    'office:version="1.3">' +
    '<office:meta>' +
    '<dc:title>Probhat Editor document</dc:title>' +
    '<dc:creator>Probhat Auto-Detect Editor</dc:creator>' +
    '<meta:generator>Probhat Auto-Detect Editor</meta:generator>' +
    '<meta:initial-creator>Probhat Auto-Detect Editor</meta:initial-creator>' +
    '</office:meta>' +
    '</office:document-meta>'
  );
}

/**
 * The editor's view settings.
 *
 * The settings are near-empty, but the part has to be present: a package
 * without it is read as incomplete.
 */
function settingsXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" ' +
    'office:version="1.3">' +
    '<office:settings/>' +
    '</office:document-settings>'
  );
}

/**
 * The styles the content refers to.
 *
 * The styles are named the way LibreOffice names its own, so an exported
 * heading is a real heading in the opened document rather than a paragraph
 * with the right font size.
 */
function stylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
    'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
    'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
    'office:version="1.3">' +
    '<office:styles>' +
    '<style:default-style style:family="paragraph">' +
    '<style:paragraph-properties fo:hyphenate="false"/>' +
    `<style:text-properties style:font-name="${EXPORT_FONT}" fo:font-family="${EXPORT_FONT}" ` +
    `style:font-name-asian="${EXPORT_FONT}" style:font-name-complex="${EXPORT_FONT}" ` +
    `fo:font-size="${EXPORT_FONT_SIZE}pt" fo:font-size-complex="${EXPORT_FONT_SIZE}pt" ` +
    `fo:language="bn" fo:country="BD" fo:language-asian="bn" fo:country-asian="BD" ` +
    `fo:language-complex="bn" fo:country-complex="BD"/>` +
    '</style:default-style>' +
    headingStyle(ODT_STYLES.heading1, 'Heading 1', '18pt') +
    headingStyle(ODT_STYLES.heading2, 'Heading 2', '16pt') +
    headingStyle(ODT_STYLES.heading3, 'Heading 3', '14pt') +
    quoteStyle() +
    listItemStyle() +
    '</office:styles>' +
    '</office:document-styles>'
  );
}

/**
 * A heading style.
 *
 * @param name The style's name.
 * @param display The style's display name.
 * @param size The heading's font size.
 */
function headingStyle(name: string, display: string, size: string): string {
  return (
    `<style:style style:name="${name}" style:display-name="${display}" style:family="paragraph" ` +
    'style:parent-style-name="Standard">' +
    '<style:paragraph-properties fo:keep-with-next="always" fo:margin-top="0.212cm" fo:margin-bottom="0.212cm" fo:text-align="start"/>' +
    `<style:text-properties fo:font-size="${size}" fo:font-size-complex="${size}" fo:font-weight="bold" fo:font-weight-complex="bold"/>` +
    '</style:style>'
  );
}

/**
 * The quote style: an indented paragraph.
 *
 * OpenDocument has no quote style of its own beyond the built-in
 * `Quotations`, so the indent is what carries it.
 */
function quoteStyle(): string {
  return (
    `<style:style style:name="${ODT_STYLES.quote}" style:display-name="Quotations" ` +
    'style:family="paragraph" style:parent-style-name="Standard">' +
    `<style:paragraph-properties fo:margin-left="${QUOTE_INDENT}" fo:text-indent="0cm" fo:margin-top="0cm" fo:margin-bottom="0cm"/>` +
    '<style:text-properties fo:font-style="italic" fo:font-style-complex="italic"/>' +
    '</style:style>'
  );
}

/**
 * The list-item style.
 *
 * The list structure carries the numbering; the style only carries the
 * paragraph's own spacing.
 */
function listItemStyle(): string {
  return (
    `<style:style style:name="${ODT_STYLES.listItem}" style:display-name="List Item" ` +
    'style:family="paragraph" style:parent-style-name="Standard">' +
    '<style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0cm"/>' +
    '</style:style>'
  );
}

/**
 * The bullet list's style.
 *
 * The list style carries the bullet itself: the character and the indents
 * the items sit at. Without it the list falls back to the reader's own
 * default, which is not the bullet the editor showed.
 *
 * The style is an *automatic* one — declared in the content part rather than
 * in the styles part — because a list style belongs to the document that
 * uses it, not to the document's general style sheet. This is also where
 * LibreOffice puts its own list styles, so a reader resolves the reference
 * the same way it would resolve one of its own.
 */
function bulletListStyle(): string {
  return (
    `<text:list-style style:name="${ODT_STYLES.bulletList}">` +
    '<text:list-level-style-bullet text:level="1" text:bullet-char="•">' +
    '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">' +
    '<style:list-level-label-alignment text:label-followed-by="listitem" ' +
    'text:space-before="0.212cm" text:min-label-width="0.635cm"/>' +
    '<style:list-level-position text:space-before="0.212cm" text:min-label-width="0.635cm"/>' +
    '</style:list-level-properties>' +
    '</text:list-level-style-bullet>' +
    '</text:list-style>'
  );
}

/**
 * The numbered list's style.
 *
 * The numbering restarts at each list, so a second numbered list in the same
 * document starts at one again rather than continuing the first one's count.
 *
 * As with the bullet list, the style is an automatic one in the content
 * part, and its name avoids the reader's own numbering styles, which would
 * otherwise take precedence over this one.
 */
function numberListStyle(): string {
  return (
    `<text:list-style style:name="${ODT_STYLES.numberList}">` +
    '<text:list-level-style-number text:level="1" style:num-format="1" ' +
    'style:num-prefix="" style:num-suffix="." style:num-letter-sync="true">' +
    '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">' +
    '<style:list-level-label-alignment text:label-followed-by="listitem" ' +
    'text:space-before="0.212cm" text:min-label-width="0.635cm"/>' +
    '<style:list-level-position text:space-before="0.212cm" text:min-label-width="0.635cm"/>' +
    '</style:list-level-properties>' +
    '</text:list-level-style-number>' +
    '</text:list-style>'
  );
}

/**
 * The document itself.
 *
 * @param paragraphs The document's paragraphs.
 * @param formats The document's formatting.
 */
function contentXml(
  paragraphs: DocumentParagraph[],
  formats: DocumentFormats,
): string {
  // The runs are built first, because each distinct combination of inline
  // formats needs an automatic style of its own, and the styles have to be
  // declared before the content that refers to them.
  const body = contentBody(paragraphs, formats);

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
    'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
    'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
    'office:version="1.3">' +
    '<office:automatic-styles>' +
    automaticStyles() +
    '</office:automatic-styles>' +
    '<office:body><office:text>' +
    body +
    '</office:text></office:body>' +
    '</office:document-content>'
  );
}

/**
 * The three character styles a run can carry.
 *
 * In OpenDocument a run's character properties do not sit on the run
 * itself: they live in a style, and the run refers to that style by name.
 * The style has to be an *automatic* one — one the document defines for
 * itself — because the properties depend on the text being exported.
 *
 * Three styles cover every combination the editor can produce: the plain
 * body text, the bold text, and the italic text.
 */
const TEXT_STYLES: {
  plain: string;
  bold: string;
  italic: string;
} = {
  plain: 'T0',
  bold: 'T1',
  italic: 'T2',
};

/**
 * The style name a run carries.
 *
 * The three styles the document defines are the plain text, the bold text
 * and the italic text. A run that is both bold and italic is rare enough in
 * practice that the editor does not produce one — the toolbar's two buttons
 * are independent — but the combination is handled by preferring bold, so a
 * run always lands on a style that exists.
 *
 * @param formats The formats the run carries.
 */
function textStyleFor(formats: InlineFormat[]): string {
  if (formats.includes('bold')) return TEXT_STYLES.bold;
  if (formats.includes('italic')) return TEXT_STYLES.italic;
  return TEXT_STYLES.plain;
}

/**
 * The automatic styles the runs refer to.
 *
 * Each style is named explicitly, because the name is what a run refers to
 * and a name that appears twice would leave the second style shadowed by
 * the first.
 */
function automaticStyles(): string {
  const text = (name: string, extra: string): string =>
    `<style:style style:name="${name}" style:family="text" ` +
    'style:parent-style-name="Standard">' +
    `<style:text-properties style:font-name="${EXPORT_FONT}" fo:font-family="${EXPORT_FONT}" ` +
    `style:font-name-asian="${EXPORT_FONT}" style:font-name-complex="${EXPORT_FONT}" ` +
    `fo:font-size="${EXPORT_FONT_SIZE}pt" fo:font-size-complex="${EXPORT_FONT_SIZE}pt" ` +
    'fo:direction="rtl" fo:writing-mode="lr-tb" fo:language="bn" fo:country="BD" ' +
    'fo:language-complex="bn" fo:country-complex="BD"' +
    (extra ? ' ' + extra : '') +
    '/></style:style>';

  return (
    text(TEXT_STYLES.plain, '') +
    text(TEXT_STYLES.bold, 'fo:font-weight="bold" fo:font-weight-complex="bold"') +
    text(TEXT_STYLES.italic, 'fo:font-style="italic" fo:font-style-complex="italic"') +
    bulletListStyle() +
    numberListStyle()
  );
}

/**
 * One paragraph of the document.
 *
 * A list item is not a bare paragraph: it belongs inside a `text:list`, and
 * the list holds the numbering. So a run of list paragraphs is collected and
 * wrapped, and the paragraphs before and after it are written as they are.
 *
 * @param paragraph The paragraph's text and offset.
 * @param formats The document's formatting.
 */
function contentParagraph(
  paragraph: DocumentParagraph,
  formats: DocumentFormats,
): string {
  const format = blockFormatAt(formats, paragraph.offset);

  if (format === 'bullet' || format === 'number') {
    // The list wraps the item itself, so the caller writes the list rather
    // than the paragraph. This function is only reached for the paragraphs
    // that are not list items, so the two kinds are kept apart by the
    // caller — see {@link contentBody}.
    return '';
  }

  return paragraphXml(paragraph, formats, format);
}

/**
 * The document body, with the list paragraphs collected into lists.
 *
 * @param paragraphs The document's paragraphs.
 * @param formats The document's formatting.
 */
function contentBody(
  paragraphs: DocumentParagraph[],
  formats: DocumentFormats,
): string {
  let body = '';
  let list: { format: 'bullet' | 'number'; items: string[] } | null = null;

  const flush = (): void => {
    if (list === null) return;
    body += listXml(list.format, list.items);
    list = null;
  };

  for (const paragraph of paragraphs) {
    const format = blockFormatAt(formats, paragraph.offset);

    if (format === 'bullet' || format === 'number') {
      if (list === null || list.format !== format) {
        flush();
        list = { format, items: [] };
      }
      list.items.push(listItemXml(paragraph, formats));
      continue;
    }

    flush();
    body += contentParagraph(paragraph, formats);
  }

  flush();
  return body;
}

/**
 * A list, with its items.
 *
 * The list's style names the numbering style — `List_20_Bullet` for bullets
 * and `Numbering_20_1` for numbers — and the styles part defines both, so
 * the exported list is a real bulleted or numbered list in the opened
 * document.
 *
 * @param format The kind of list.
 * @param items The list items, already rendered.
 */
function listXml(format: 'bullet' | 'number', items: string[]): string {
  const style =
    format === 'bullet' ? ODT_STYLES.bulletList : ODT_STYLES.numberList;

  return (
    `<text:list text:style-name="${style}">` +
    items.join('') +
    '</text:list>'
  );
}

/**
 * One list item.
 *
 * @param paragraph The item's text and offset.
 * @param formats The document's formatting.
 */
function listItemXml(
  paragraph: DocumentParagraph,
  formats: DocumentFormats,
): string {
  return (
    `<text:list-item><text:p text:style-name="${ODT_STYLES.listItem}">` +
    buildRuns(paragraph, formats).join('') +
    '</text:p></text:list-item>'
  );
}

/**
 * A paragraph, with its runs.
 *
 * @param paragraph The paragraph's text and offset.
 * @param formats The document's formatting.
 * @param format The paragraph's block format.
 */
function paragraphXml(
  paragraph: DocumentParagraph,
  formats: DocumentFormats,
  format: BlockFormat,
): string {
  const style = styleNameFor(format);
  const styleAttribute = style === null ? '' : ` text:style-name="${style}"`;
  const runs = buildRuns(paragraph, formats).join('');

  return `<text:p${styleAttribute}>${runs}</text:p>`;
}

/**
 * Split a paragraph into runs at its inline-format boundaries.
 *
 * The runs are cut where a format starts or ends, so that a run carries a
 * single, uniform set of formats. A run that carries no format is still
 * emitted, because it is the text between two bold words.
 *
 * @param paragraph The paragraph's text and offset.
 * @param formats The document's formatting.
 */
function buildRuns(
  paragraph: DocumentParagraph,
  formats: DocumentFormats,
): string[] {
  const runs: string[] = [];
  const text = paragraph.text;

  // The boundaries are the offsets inside the paragraph where a format
  // starts or ends.
  const boundaries = new Set<number>([0, text.length]);

  for (const range of formats.inlines) {
    const start = range.from - paragraph.offset;
    const end = range.to - paragraph.offset;
    if (start >= 0 && start <= text.length) boundaries.add(start);
    if (end >= 0 && end <= text.length) boundaries.add(end);
  }

  const cuts = [...boundaries].sort((a, b) => a - b);

  for (let i = 0; i < cuts.length - 1; i += 1) {
    const start = cuts[i]!;
    const end = cuts[i + 1]!;
    if (end <= start) continue;

    const slice = text.slice(start, end);
    if (slice.length === 0) continue;

    const active = inlineFormatsAt(formats, paragraph.offset + start);

    runs.push(
      `<text:span text:style-name="${textStyleFor(active)}">${escapeXml(slice)}</text:span>`,
    );
  }

  return runs;
}

/**
 * The inline formats covering a character offset.
 *
 * @param formats The document's formatting.
 * @param offset The offset to look up.
 */
function inlineFormatsAt(
  formats: DocumentFormats,
  offset: number,
): InlineFormat[] {
  const found: InlineFormat[] = [];

  for (const range of formats.inlines) {
    if (offset >= range.from && offset < range.to) found.push(range.format);
  }

  return found;
}

/**
 * Escape the characters XML cannot hold literally.
 *
 * @param text The text to escape.
 */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Encode a string as UTF-8.
 *
 * @param xml The XML text.
 */
function encodeXml(xml: string): Uint8Array {
  return new TextEncoder().encode(xml);
}

// --- The zip --------------------------------------------------------------

/**
 * One file inside a zip archive.
 */
interface ZipEntry {
  /** The entry's path in the archive. */
  name: string;
  /** The entry's contents as they go into the archive. */
  data: Uint8Array;
  /** The entry's contents before compression. */
  original: Uint8Array;
  /** Store the entry uncompressed rather than deflating it. */
  store?: boolean;
}

/**
 * Build a zip archive.
 *
 * The archive is written by hand rather than with a library: an ODT is the
 * only zip this project makes, and a zip is a well-specified format that
 * takes about a hundred lines. Writing it here means the export carries no
 * dependency at all.
 *
 * The result is a plain zip — no zip64, no encryption — which is what every
 * ODT reader expects.
 *
 * @param entries The files to put in the archive.
 */
function buildZip(entries: ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    // The name is UTF-8 and flagged as such, because a Bengali file name
    // would otherwise be read as the local code page.
    const nameBytes = new TextEncoder().encode(entry.name);
    // The checksum and the recorded size are of the *original* contents,
    // which is what the reader verifies after it decompresses.
    const crc = crc32(entry.original);

    // The `mimetype` entry is stored; everything else arrives already
    // deflated, because the XML compresses well and the file is smaller
    // for it.
    const stored = entry.store === true;
    const body = entry.data;
    const method = stored ? 0 : 8;

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);

    localView.setUint32(0, 0x04034b50, true);
    // The version needed to extract: 2.0 for stored, 2.0 for deflate.
    localView.setUint16(4, 20, true);
    // The general-purpose flags: bit 11 says the name is UTF-8.
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, method, true);
    // The time and date are fixed, so the same document always produces the
    // same bytes.
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0x0021, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, body.length, true);
    localView.setUint32(22, entry.original.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    chunks.push(local, body);

    // The central directory repeats the same details, so a reader can find
    // the entry without walking the local headers.
    const record = new Uint8Array(46 + nameBytes.length);
    const recordView = new DataView(record.buffer);

    recordView.setUint32(0, 0x02014b50, true);
    recordView.setUint16(4, 20, true);
    recordView.setUint16(6, 20, true);
    recordView.setUint16(8, 0x0800, true);
    recordView.setUint16(10, method, true);
    recordView.setUint16(12, 0, true);
    recordView.setUint16(14, 0x0021, true);
    recordView.setUint32(16, crc, true);
    recordView.setUint32(20, body.length, true);
    recordView.setUint32(24, entry.original.length, true);
    recordView.setUint16(28, nameBytes.length, true);
    recordView.setUint16(30, 0, true);
    recordView.setUint16(32, 0, true);
    recordView.setUint16(34, 0, true);
    recordView.setUint16(36, 0, true);
    recordView.setUint32(38, 0, true);
    recordView.setUint32(42, offset, true);
    record.set(nameBytes, 46);

    central.push(record);
    offset += local.length + body.length;
  }

  const centralSize = central.reduce((total, chunk) => total + chunk.length, 0);

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);

  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const size =
    chunks.reduce((total, chunk) => total + chunk.length, 0) +
    centralSize +
    end.length;

  const archive = new Uint8Array(size);
  let position = 0;

  for (const chunk of chunks) {
    archive.set(chunk, position);
    position += chunk.length;
  }
  for (const chunk of central) {
    archive.set(chunk, position);
    position += chunk.length;
  }
  archive.set(end, position);

  return archive;
}

/**
 * The CRC-32 of a byte array.
 *
 * The table is built once, because the zip's checksum is the one thing in
 * the format that has to be right for any reader to accept the archive.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }

  return table;
})();

/**
 * The CRC-32 of a byte array.
 *
 * @param bytes The bytes to checksum.
 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Deflate a byte array.
 *
 * The compression is the platform's own: `CompressionStream` with the
 * `deflate-raw` format is the raw deflate that a zip entry holds, and it is
 * present in every browser that can run this editor and in Node, so the
 * export carries no compression dependency of its own.
 *
 * @param bytes The bytes to compress.
 */
async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  // A copy into a fresh buffer: the writer needs a view whose buffer is
  // known not to be shared.
  void writer.write(bytes.slice().buffer);
  void writer.close();

  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let position = 0;

  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }

  return out;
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
