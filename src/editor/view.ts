/**
 * The CodeMirror view — the only module that touches the DOM.
 *
 * Everything it does is an adapter: it reads the document and the caret out
 * of CodeMirror, hands them to the pure pipeline, and applies the plan the
 * pipeline returns as a single transaction. It makes no decisions of its own.
 *
 * Two CodeMirror specifics drive the design:
 *
 *   - A transaction states its own selection. The caret after a conversion
 *     is therefore *computed*, not guessed: `from + bengali.length`.
 *   - `ChangeSet.iterChanges` reports every change in a transaction, so the
 *     converted-span store maps its stored offsets through them exactly,
 *     without re-scanning the document.
 *
 * The Phase 4 controls live here too, because they are all editor gestures:
 * a keypress, a click, or a button. Each one turns into a transaction, and
 * each one goes through the same pure planning functions the auto-converter
 * uses.
 */

import {
  EditorState,
  StateEffect,
  StateField,
  RangeSet,
  RangeSetBuilder,
  type Extension,
  type Transaction,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
  placeholder,
  type DecorationSet,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, invertedEffects } from '@codemirror/commands';
import { highlightSelectionMatches } from '@codemirror/search';

import type { DetectorWordlists } from '../core/detector';
import { isWordBoundary } from '../core/detector';
import { SpanStore, type ConvertedSpan } from './spans';
import { planConversion } from './pipeline';
import type { EditorMode } from './decision';
import { nextMode } from './modes';
import { planRevert, planToggle } from './toggle';
import type { IgnoreList } from './ignorelist';
import { findProtectedRanges } from './protected';
import { WordPopover } from './popover';
import {
  FormatStore,
  lineAlignedRange,
  shouldApplyInline,
  type BlockFormat,
  type DocumentFormats,
  type InlineFormat,
} from './formatting';

/**
 * A report of one conversion, handed back to the application.
 */
export interface ConversionReport {
  /** The Latin that was replaced. */
  latin: string;
  /** The Bengali that replaced it. */
  bengali: string;
  /** Where the conversion happened. */
  from: number;
}

/**
 * A report of one revert, handed back to the application.
 */
export interface RevertReport {
  /** The Latin that was restored. */
  latin: string;
  /** The Bengali that was replaced. */
  bengali: string;
  /** Where the revert happened. */
  from: number;
}

/**
 * The effect carrying a conversion report out of the state field.
 */
export const reportConversion = StateEffect.define<ConversionReport | null>();

/**
 * The effect that records a converted span.
 *
 * The recording rides on the transaction rather than happening afterwards, so
 * that it is part of the history: undoing a conversion removes the span with
 * the text, and redoing it brings the span back.
 */
const recordSpan = StateEffect.define<{
  from: number;
  to: number;
  latin: string;
  bengali: string;
}>();

/**
 * The effect that removes a converted span.
 *
 * This is the inverse of {@link recordSpan}. The history extension stores it
 * as the inverted form of a recording, so that undoing a conversion drops the
 * span and redoing it restores the span.
 *
 * It carries the same Latin and Bengali as the recording it inverts, so
 * that the inversion is exact.
 */
const removeSpan = StateEffect.define<{
  from: number;
  to: number;
  latin: string;
  bengali: string;
}>();

/**
 * Teach the history how to invert a span recording.
 *
 * The history extension asks for the inverted effects of a transaction and
 * stores them, so that undoing the transaction can undo the effect as well.
 * Without this, undoing a conversion would restore the Latin text but leave
 * the span behind, describing a document that no longer exists.
 *
 * The two effects invert each other: a recording becomes a removal, and a
 * removal becomes a recording. That symmetry is what lets the history carry
 * the effect through an undo *and* a redo — the history stores the inverted
 * form of whatever it is given, and hands that back when the transaction is
 * replayed.
 */
const spanHistoryExtension = invertedEffects.of((tr) => {
  const inverted: StateEffect<any>[] = [];

  for (const effect of tr.effects) {
    if (effect.is(recordSpan)) {
      inverted.push(
        removeSpan.of({
          from: effect.value.from,
          to: effect.value.to,
          latin: effect.value.latin,
          bengali: effect.value.bengali,
        }),
      );
      continue;
    }

    if (effect.is(removeSpan)) {
      inverted.push(
        recordSpan.of({
          from: effect.value.from,
          to: effect.value.to,
          latin: effect.value.latin,
          bengali: effect.value.bengali,
        }),
      );
    }
  }

  return inverted;
});

/**
 * The state field holding the converted-span store.
 *
 * The store lives in the editor state rather than in a closure, so that undo
 * and redo restore it alongside the text. Without that, undoing a conversion
 * would leave the store describing a document that no longer exists.
 *
 * The field is the *only* owner of the store. Everything else — the
 * pipeline, the keydown handler, the application — reaches it through
 * `view.state.field(spanStoreField)`, so there is exactly one store and its
 * offsets are always the ones the field maintains.
 */
const spanStoreField = StateField.define<SpanStore>({
  create: () => new SpanStore(),
  update(store, tr) {
    // Map every stored offset through the change. `iterChanges` reports the
    // changes in *document* coordinates, which is what the store holds.
    if (tr.docChanged) {
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        store.applyChange({
          from: fromA,
          removed: toA - fromA,
          inserted: inserted.toString().length,
        });
      });
    }

    for (const effect of tr.effects) {
      if (effect.is(recordSpan)) {
        const { from, to, latin, bengali } = effect.value;

        // The effect decides what to do by looking at the document it
        // produced. If the Bengali is sitting at the recorded range, the
        // span belongs there; if it is not, the Bengali has been undone
        // and the span must go.
        //
        // This makes the effect self-inverting, which is what lets the
        // history carry it through an undo and a redo.
        if (tr.newDoc.sliceString(from, to) !== bengali) {
          store.removeOverlapping(from, to);
          continue;
        }

        // Recording is idempotent: a span already covering that range is
        // left alone.
        const existing = store.spanAt(from);
        if (existing && existing.from === from && existing.to === to) continue;

        store.record(from, to, latin, bengali);
        continue;
      }

      if (effect.is(removeSpan)) {
        store.removeOverlapping(effect.value.from, effect.value.to);
      }
    }

    return store;
  },
});

/**
 * The effect that replaces the document's formatting.
 *
 * The whole set is carried, rather than a single range, because a format
 * toggle is a *decision about the document* — the toolbar computes the new
 * set and hands it over. The effect is what the history inverts.
 */
const setFormats = StateEffect.define<{
  /** The document's formats after the change. */
  formats: DocumentFormats;
  /**
   * The document's formats before the change.
   *
   * The history needs this to invert the change exactly: undoing a bold run
   * has to restore the heading that was there too, not wipe the document's
   * formatting bare.
   */
  previous: DocumentFormats;
}>();

/**
 * Teach the history how to invert a formatting change.
 *
 * The same pattern the converted spans use: the history stores the
 * inverted form of whatever it is given, so that undoing a format toggle
 * restores the formats the document had before it and redoing it puts them
 * back.
 */
const formatHistoryExtension = invertedEffects.of((tr) => {
  const inverted: StateEffect<any>[] = [];

  for (const effect of tr.effects) {
    if (effect.is(setFormats)) {
      // The inverse restores the formats the document had *before* the
      // change, so undoing one format toggle leaves the others alone.
      inverted.push(
        setFormats.of({
          formats: effect.value.previous,
          previous: effect.value.formats,
        }),
      );
    }
  }

  return inverted;
});

/**
 * The state field holding the formatting store.
 *
 * The store lives in the editor state rather than in a closure, so that
 * undo and redo restore it alongside the text — the same reason the
 * converted-span store lives there.
 */
const formatStoreField = StateField.define<FormatStore>({
  create: () => new FormatStore(),
  update(store, tr) {
    // Map the stored offsets through the change, exactly as the span store
    // does. A conversion changes the length of the text it replaces, and
    // the formats covering that text have to grow with it.
    if (tr.docChanged) {
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        store.applyChange({
          from: fromA,
          removed: toA - fromA,
          inserted: inserted.toString().length,
        });
      });
    }

    for (const effect of tr.effects) {
      if (effect.is(setFormats)) {
        store.replace(effect.value.formats);
      }
    }

    return store;
  },
});

/**
 * The state field that draws the formatting.
 *
 * It reads the store the other field holds and turns it into decorations.
 * Keeping the drawing separate from the storing means the store stays a
 * plain object with no view in it, and the decorations are recomputed
 * whenever either the store or the document changes.
 */
const formatDecorationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(_deco, tr) {
    // The decorations are rebuilt from the store after every change, so
    // they always describe the document as it now is.
    const store = tr.state.field(formatStoreField);
    return buildFormatDecorations(store.snapshot(), tr.state.doc);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * The decorations that draw the formatting.
 *
 * The document text stays flat — the formatting is *drawn*, not encoded in
 * the text — so the converter, the drafts and the plain-text export all
 * keep working on the same flat text they work on today.
 */
/**
 * Build the decorations for a document's formats.
 *
 * @param formats The document's formats.
 * @param doc The document, for the line decorations.
 */
function buildFormatDecorations(
  formats: DocumentFormats,
  doc: { length: number; lineAt: (pos: number) => { from: number; to: number } },
): DecorationSet {
  const marks = new RangeSetBuilder<Decoration>();

  for (const range of formats.inlines) {
    const from = Math.max(0, Math.min(range.from, doc.length));
    const to = Math.max(from, Math.min(range.to, doc.length));
    if (to <= from) continue;

    marks.add(
      from,
      to,
      Decoration.mark({
        class: `doc-inline doc-inline--${range.format}`,
      }),
    );
  }

  // The line decorations are built separately, because a line decoration
  // is added to the line it decorates rather than to a character range.
  const lines = new RangeSetBuilder<Decoration>();

  for (const range of formats.blocks) {
    const from = Math.max(0, Math.min(range.from, doc.length));
    const to = Math.max(from, Math.min(range.to, doc.length));

    // Every line the range touches is decorated.
    let position = from;
    while (position <= to) {
      const line = doc.lineAt(position);
      lines.add(
        line.from,
        line.from,
        Decoration.line({ class: `doc-block doc-block--${range.format}` }),
      );
      if (line.to >= to) break;
      position = line.to + 1;
    }
  }

  return RangeSet.join([marks.finish(), lines.finish()]);
}

/**
 * Apply a block format to the lines the selection covers.
 *
 * A heading is a property of a whole line, so the selection is widened to
 * the lines it touches before the format is set.
 *
 * @param view The editor view.
 * @param format The format to set.
 * @returns `true` when a format was applied.
 */
export function applyBlockFormat(view: EditorView, format: BlockFormat): boolean {
  const store = view.state.field(formatStoreField);
  const text = view.state.doc.toString();
  const selection = view.state.selection.main;

  // A caret with no selection still names a line, and a heading is a
  // property of a line — so a collapsed selection is widened to the line
  // it sits on rather than being refused.
  const from = selection.empty ? selection.head : selection.from;
  const to = selection.empty ? selection.head + 1 : selection.to;

  const range = lineAlignedRange(text, from, to);
  if (!range) return false;

  // The new formats are worked out on a *copy* of the store, and the live
  // store is left alone. The transaction is what installs them, so the
  // store is only ever changed by the field that owns it — which is what
  // keeps the store in step with the document through every later change.
  const previous = store.snapshot();
  const next = new FormatStore();
  next.replace(previous);
  next.setBlock(range.from, range.to, format);

  view.dispatch({
    effects: setFormats.of({ formats: next.snapshot(), previous }),
    userEvent: 'input.format',
  });

  return true;
}

/**
 * Toggle an inline format over the selection.
 *
 * The format is applied when the selection is not already wholly covered by
 * it, and removed when it is — so pressing bold twice leaves the text as it
 * was.
 *
 * @param view The editor view.
 * @param format The format to toggle.
 * @returns `true` when the format was toggled.
 */
export function toggleInlineFormat(view: EditorView, format: InlineFormat): boolean {
  const store = view.state.field(formatStoreField);
  const selection = view.state.selection.main;

  if (selection.empty) return false;

  const from = selection.from;
  const to = selection.to;

  // As with the block format, the new formats are worked out on a copy and
  // installed by the transaction, so the live store is only ever written by
  // the field that owns it.
  const previous = store.snapshot();
  const next = new FormatStore();
  next.replace(previous);

  if (shouldApplyInline(previous, from, to, format)) {
    next.setInline(from, to, format);
  } else {
    next.clearInline(from, to, format);
  }

  view.dispatch({
    effects: setFormats.of({ formats: next.snapshot(), previous }),
    userEvent: 'input.format',
  });

  return true;
}

/**
 * The editor's shared settings.
 */
export interface EditorSettings {
  /** The wordlists the detector consults. */
  lists: DetectorWordlists;
  /** The editor's operating mode. */
  mode: EditorMode;
  /** The words the user never wants converted. */
  ignoreList?: IgnoreList | null;
  /** Called after each conversion, so the application can show a status. */
  onConversion?: (report: ConversionReport) => void;
  /** Called after each revert, so the application can show a status. */
  onRevert?: (report: RevertReport) => void;
  /** Called when the operating mode changes. */
  onModeChange?: (mode: EditorMode) => void;
  /** Called when the user ignores or un-ignores a word. */
  onIgnoreChange?: (word: string, ignored: boolean) => void;
  /**
   * Called when the user asks for a word to be ignored.
   *
   * The editor flips the word in its own ignore list; the application is
   * told so it can persist the list.
   */
  onRequestIgnore?: (word: string, ignored: boolean) => void;
  /**
   * Called when the document or the selection changes.
   *
   * The application uses this to refresh the status bar and the formatting
   * toolbar, both of which show facts derived from the editor's own state.
   * It fires on a selection change as well as on a text change, because a
   * selection change is what moves the toolbar's pressed buttons.
   */
  onChange?: () => void;
}

/**
 * The editor instance and the pieces the application needs.
 */
export interface ProbhatEditor {
  /** The CodeMirror view. */
  view: EditorView;
  /** The converted-span store. */
  spans: SpanStore;
  /** The formatting store. */
  formats: FormatStore;
  /** The inline word control's popover. */
  popover: WordPopover;
  /** Replace the wordlists, once they have loaded. */
  setWordlists: (lists: DetectorWordlists) => void;
  /** Change the operating mode. */
  setMode: (mode: EditorMode) => void;
  /** The current operating mode. */
  getMode: () => EditorMode;
  /** The current document text. */
  getText: () => string;
  /**
   * The document's formats.
   *
   * A snapshot, so the caller cannot mutate the store by holding on to it.
   */
  getFormats: () => DocumentFormats;
  /**
   * Replace the document's formats.
   *
   * Used when a draft is restored.
   *
   * @param formats The formats to hold.
   */
  setFormats: (formats: DocumentFormats) => void;
  /** Apply a block format to the lines the selection covers. */
  applyBlockFormat: (format: BlockFormat) => boolean;
  /** Toggle an inline format over the selection. */
  toggleInlineFormat: (format: InlineFormat) => boolean;
  /**
   * Open the inline control over the word at `position`.
   *
   * This is what a click on a word does. It is exposed so the control can
   * be driven without synthesising pointer coordinates.
   *
   * @param position The offset that was clicked.
   * @returns `true` when the control was opened.
   */
  openControlAt: (position: number) => boolean;
  /** Destroy the editor. */
  destroy: () => void;
}

/**
 * The live settings, reachable from the extension's closures.
 */
interface EditorRuntime {
  lists: DetectorWordlists;
  mode: EditorMode;
  ignoreList: IgnoreList | null;
}

/**
 * Create the editor.
 *
 * @param parent The element to mount into.
 * @param settings The editor's settings.
 */
export function createEditor(parent: HTMLElement, settings: EditorSettings): ProbhatEditor {
  const runtime: EditorRuntime = {
    lists: settings.lists,
    mode: settings.mode,
    ignoreList: settings.ignoreList ?? null,
  };

  const popover = new WordPopover(parent);

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        // The control extension comes *before* the history keymap, so that
        // its `Mod-z` binding wins: the one-keystroke revert takes priority
        // over the ordinary undo, because it is the more useful answer
        // right after a conversion.
        probhatControlExtension(runtime, settings, popover),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        spanStoreField,
        spanHistoryExtension,
        formatStoreField,
        formatHistoryExtension,
        formatDecorationField,
        EditorView.lineWrapping,
        placeholder('Type here. Probhat Bangla is converted as you finish each word.'),
        probhatConversionExtension(runtime, settings),
        // The application's own view of the editor's state. The status bar
        // and the formatting toolbar both show facts derived from the
        // document and the selection, so they are refreshed from here rather
        // than being kept in step by hand.
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) settings.onChange?.();
        }),
        EditorView.theme({
          '&': { height: '100%' },
          '.cm-content': {
            // The writing surface is set in the text face, not the UI face:
            // this is prose, and prose reads better in a serif. The Bengali
            // runs inside it carry their own face, set below.
            fontFamily: 'var(--font-text)',
            fontSize: '18px',
            lineHeight: '1.85',
          },
          '.cm-scroller': { overflow: 'auto' },
          // The Bengali runs get the Bengali font explicitly, so the Latin
          // text keeps the text face and the two do not fight over metrics.
          '.bn': { fontFamily: 'var(--font-bengali)' },
          // A heading is a real heading in the document model, so it is
          // drawn with a real heading's metrics rather than with a larger
          // font on an ordinary line.
          '.doc-block--h1': {
            fontSize: '1.55em',
            fontWeight: '600',
            lineHeight: '1.35',
            marginTop: '0.5em',
            marginBottom: '0.15em',
          },
          '.doc-block--h2': {
            fontSize: '1.28em',
            fontWeight: '600',
            lineHeight: '1.4',
            marginTop: '0.4em',
            marginBottom: '0.1em',
          },
          '.doc-block--h3': {
            fontSize: '1.1em',
            fontWeight: '600',
            lineHeight: '1.45',
            marginTop: '0.3em',
          },
          '.doc-block--quote': {
            paddingLeft: '1.1rem',
            borderLeft: '2px solid var(--accent)',
            fontStyle: 'italic',
            color: 'var(--muted)',
          },
          // The list marker is drawn by the editor, not by the text: the
          // document stays flat, so the marker is a decoration rather than
          // a character.
          '.doc-block--bullet': {
            paddingLeft: '1.4rem',
            position: 'relative',
          },
          '.doc-block--bullet::before': {
            content: '•',
            position: 'absolute',
            left: '0.5rem',
          },
          '.doc-block--number': {
            paddingLeft: '1.4rem',
            position: 'relative',
          },
          '.doc-inline--bold': { fontWeight: '700' },
          '.doc-inline--italic': { fontStyle: 'italic' },
        }),
        EditorView.contentAttributes.of({ 'aria-label': 'Probhat editor' }),
      ],
    }),
  });

  return {
    view,
    spans: view.state.field(spanStoreField),
    formats: view.state.field(formatStoreField),
    popover,
    setWordlists: (next) => {
      runtime.lists = next;
    },
    setMode: (next) => {
      runtime.mode = next;
      settings.onModeChange?.(next);
    },
    getMode: () => runtime.mode,
    getText: () => view.state.doc.toString(),
    getFormats: () => view.state.field(formatStoreField).snapshot(),
    setFormats: (formats) => {
      const store = view.state.field(formatStoreField);
      view.dispatch({
        effects: setFormats.of({ formats, previous: store.snapshot() }),
      });
    },
    applyBlockFormat: (format) => applyBlockFormat(view, format),
    toggleInlineFormat: (format) => toggleInlineFormat(view, format),
    openControlAt: (position: number) =>
      openWordControl(view, position, runtime, settings, popover),
    destroy: () => {
      popover.destroy();
      view.destroy();
    },
  };
}

/**
 * The extension that converts a word when the user types a boundary
 * character.
 *
 * The boundary character is consumed and re-inserted as part of the same
 * transaction that converts the word, so the document never shows an
 * intermediate state and the caret never has to be restored by hand.
 */
function probhatConversionExtension(
  runtime: EditorRuntime,
  settings: EditorSettings,
): Extension {
  return EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.key.length !== 1) return false;
      if (event.ctrlKey || event.metaKey || event.altKey) return false;

      const char = event.key;
      if (!isWordBoundary(char)) return false;

      const selection = view.state.selection.main;
      if (!selection.empty) return false;

      const text = view.state.doc.toString();
      const caret = selection.head;

      // The one store, owned by the editor state.
      const spans = view.state.field(spanStoreField);

      const plan = planConversion(
        text,
        caret,
        char,
        runtime.lists,
        spans,
        runtime.mode,
        { ignoreList: runtime.ignoreList },
      );

      if (plan.kind === 'none') return false;

      // Build the transaction. The caret is stated, not inferred.
      const effects: StateEffect<any>[] = [];
      const isConversion =
        plan.kind === 'convert' && plan.latin !== undefined && plan.bengali !== undefined;

      if (isConversion) {
        effects.push(
          reportConversion.of({ latin: plan.latin!, bengali: plan.bengali!, from: plan.from }),
        );
        // The recording rides on the transaction, so undo and redo carry it
        // with the text. The span covers the Bengali, which starts where the
        // Latin started and is as long as the Bengali.
        effects.push(
          recordSpan.of({
            from: plan.from,
            to: plan.from + plan.bengali!.length,
            latin: plan.latin!,
            bengali: plan.bengali!,
          }),
        );
      }

      const tr: Transaction = view.state.update({
        changes: { from: plan.from, to: plan.to, insert: plan.insert },
        selection: { anchor: plan.caret },
        effects,
        userEvent: 'input.complete',
      });

      view.dispatch(tr);

      if (isConversion) {
        settings.onConversion?.({ latin: plan.latin!, bengali: plan.bengali!, from: plan.from });
      }

      return true;
    },
  });
}

/**
 * The Phase 4 control extension: revert, mode switching, and the
 * click-to-toggle gesture.
 *
 * Each control is an *editor gesture* — a keypress or a click — so each one
 * belongs here rather than in a pure module. What each one *does* is
 * planned by a pure function, so the decisions stay testable.
 */
function probhatControlExtension(
  runtime: EditorRuntime,
  settings: EditorSettings,
  popover: WordPopover,
): Extension {
  return [
    // The one-keystroke revert. It is bound ahead of the history keymap, so
    // it wins over the ordinary undo when a conversion can be reverted.
    //
    // The formatting shortcuts live here too, for the same reason: the
    // default keymap binds `Mod-b` to insertBold and `Mod-i` to insertItalic,
    // and those would otherwise shadow the document's own bold and italic.
    keymap.of([
      {
        key: 'Mod-z',
        run: (view) => revertLastConversion(view, settings),
      },
      {
        key: 'Mod-b',
        run: (view) => toggleInlineFormat(view, 'bold'),
      },
      {
        key: 'Mod-i',
        run: (view) => toggleInlineFormat(view, 'italic'),
      },
      {
        key: 'Mod-Shift-7',
        run: (view) => applyBlockFormat(view, 'bullet'),
      },
      {
        key: 'Mod-Shift-8',
        run: (view) => applyBlockFormat(view, 'number'),
      },
      {
        key: 'Alt-b',
        run: () => {
          const mode = nextMode(runtime.mode);
          runtime.mode = mode;
          settings.onModeChange?.(mode);
          return true;
        },
      },
      {
        key: 'Escape',
        run: () => {
          if (!popover.visible) return false;
          popover.hide();
          return true;
        },
      },
    ]),

    // The click-to-toggle gesture: a click on a word opens the inline
    // control over it.
    EditorView.domEventHandlers({
      mousedown(event, view) {
        // Only a plain left click opens the control. A modifier means the
        // user wants something else — a selection, a context menu.
        if (event.button !== 0) return false;
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;

        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position === null) return false;

        // A click outside the word that the control is already showing closes
        // it rather than opening a new one.
        const existing = popover.state;
        if (existing && (position < existing.from || position >= existing.to)) {
          popover.hide();
          return false;
        }

        return openWordControl(view, position, runtime, settings, popover);
      },
    }),
  ];
}

/**
 * Revert the most recent auto-conversion back to its original Latin.
 *
 * This is *not* the ordinary undo. The ordinary undo would take back the
 * boundary character too, and the user would have to press it twice to get
 * the Latin back. A revert takes back exactly the conversion and leaves
 * everything else — the boundary character, anything typed since — alone.
 *
 * The revert is exact: the Latin is the keystrokes the user typed, restored
 * verbatim.
 *
 * @param view The editor view.
 * @param settings The editor's settings.
 * @returns `true` when a conversion was reverted.
 */
export function revertLastConversion(
  view: EditorView,
  settings: EditorSettings,
): boolean {
  const spans = view.state.field(spanStoreField);

  // The most recent conversion is the last recorded span, and it is the one
  // nearest the end of the document.
  const span = spans.all[spans.size - 1];
  if (!span) return false;

  // The span must still describe the document: if the user has edited the
  // converted text since, the recorded Bengali no longer matches what is
  // there, and reverting it would clobber their edit.
  const current = view.state.doc.sliceString(span.from, span.to);
  if (current !== span.bengali) return false;

  const plan = planRevert(span.from, span.to, span.latin, span.bengali);
  if (plan.kind !== 'to-latin') return false;

  view.dispatch({
    changes: { from: plan.from, to: plan.to, insert: plan.latin },
    effects: removeSpan.of({
      from: plan.from,
      to: plan.to,
      latin: plan.latin,
      bengali: plan.bengali,
    }),
    userEvent: 'input.complete',
  });

  settings.onRevert?.({ latin: plan.latin, bengali: plan.bengali, from: plan.from });
  return true;
}

/**
 * Open the inline control over the word at `position`.
 *
 * The control offers what the word's state allows: a toggle back to Latin
 * for a converted word, a toggle to Bengali for a Latin word the detector
 * recognises, and always the ignore action.
 *
 * @param view The editor view.
 * @param position The offset that was clicked.
 * @param runtime The live settings.
 * @param settings The editor's settings.
 * @param popover The inline control's popover.
 * @returns `true` when the control was opened.
 */
export function openWordControl(
  view: EditorView,
  position: number,
  runtime: EditorRuntime,
  settings: EditorSettings,
  popover: WordPopover,
): boolean {
  const spans = view.state.field(spanStoreField);
  const text = view.state.doc.toString();

  const span = spans.spanAt(position);

  // The word is the whole run of word characters, but a converted span may
  // cover a run the word-boundary rules would split. When the click lands
  // inside a converted span, the span *is* the word.
  const word = span
    ? { from: span.from, to: span.to, text: span.bengali }
    : findWordAt(text, position);

  if (!word) return false;

  // A word inside code or a quotation is not prose, so it is never
  // converted — but it may still be ignored.
  const protectedRanges = findProtectedRanges(text);
  const inProtectedRegion = protectedRanges.some(
    (range) => word.from < range.to && word.to > range.from,
  );

  // The detector decides whether the word could be converted. It is asked
  // only for a word that is not protected and is not already Bengali.
  const convertible =
    !inProtectedRegion &&
    !span &&
    planToggle(word.from, word.to, word.text, runtime.lists).kind === 'to-bengali';

  const rect = view.coordsAtPos(word.from) ?? view.coordsAtPos(position);

  popover.show(
    {
      word: word.text,
      from: word.from,
      to: word.to,
      span,
      ignored: runtime.ignoreList?.has(word.text) ?? false,
      convertible,
      rect: rect ?? { top: 0, left: 0, bottom: 0, right: 0 },
    },
    {
      onToggleToLatin: () => {
        if (!span) return;
        if (!revertSpan(view, span)) return;
        settings.onRevert?.({ latin: span.latin, bengali: span.bengali, from: span.from });
      },
      onToggleToBangla: () => convertWord(view, word.from, word.to, word.text, runtime, settings),
      onIgnore: () => toggleIgnored(runtime, settings, word.text),
      onUnignore: () => toggleIgnored(runtime, settings, word.text),
    },
  );

  return true;
}

/**
 * Put a converted span back to the Latin it came from.
 *
 * The revert is exact: the Latin is the keystrokes the user typed. The span
 * must still describe the document — if the user has edited the converted
 * text since, their edit is left alone.
 *
 * @param view The editor view.
 * @param span The converted span.
 * @returns `true` when the span was reverted.
 */
export function revertSpan(view: EditorView, span: ConvertedSpan): boolean {
  const current = view.state.doc.sliceString(span.from, span.to);
  if (current !== span.bengali) return false;

  const plan = planRevert(span.from, span.to, span.latin, span.bengali);
  if (plan.kind !== 'to-latin') return false;

  view.dispatch({
    changes: { from: plan.from, to: plan.to, insert: plan.latin },
    effects: removeSpan.of({
      from: plan.from,
      to: plan.to,
      latin: plan.latin,
      bengali: plan.bengali,
    }),
    userEvent: 'input.complete',
  });

  return true;
}

/**
 * Convert a Latin word to Bengali, and record it as a converted span.
 *
 * @param view The editor view.
 * @param from Where the word starts.
 * @param to Where the word ends.
 * @param text The word's Latin.
 * @param runtime The live settings.
 * @param settings The editor's settings.
 * @returns `true` when the word was converted.
 */
export function convertWord(
  view: EditorView,
  from: number,
  to: number,
  text: string,
  runtime: EditorRuntime,
  settings: EditorSettings,
): boolean {
  const plan = planToggle(from, to, text, runtime.lists);
  if (plan.kind !== 'to-bengali') return false;

  view.dispatch({
    changes: { from: plan.from, to: plan.to, insert: plan.bengali },
    effects: recordSpan.of({
      from: plan.from,
      to: plan.from + plan.bengali.length,
      latin: plan.latin,
      bengali: plan.bengali,
    }),
    userEvent: 'input.complete',
  });

  settings.onConversion?.({
    latin: plan.latin,
    bengali: plan.bengali,
    from: plan.from,
  });

  return true;
}

/**
 * The word around a click position.
 *
 * Unlike the word the user is *typing* — which ends at the caret — a
 * clicked word is the run of word characters on *both* sides of the click.
 */
function findWordAt(
  text: string,
  position: number,
): { from: number; to: number; text: string } | null {
  if (text.length === 0) return null;

  const clamped = Math.max(0, Math.min(position, text.length - 1));

  // A click on whitespace is not a click on a word.
  if (isWordBoundary(text[clamped] ?? '')) return null;

  let from = clamped;
  while (from > 0 && !isWordBoundary(text[from - 1] ?? '')) from -= 1;

  let to = clamped + 1;
  while (to < text.length && !isWordBoundary(text[to] ?? '')) to += 1;

  return { from, to, text: text.slice(from, to) };
}

/**
 * Ignore a word, so it is never converted again.
 *
 * The list is consulted before the detector, so an ignored word is left
 * alone no matter what the mode says.
 *
 * @param runtime The live settings.
 * @param settings The editor's settings.
 * @param word The word to ignore.
 * @returns `true` when the word is ignored afterwards.
 */
export function toggleIgnored(
  runtime: EditorRuntime,
  settings: EditorSettings,
  word: string,
): boolean {
  if (!runtime.ignoreList) return false;

  const ignored = runtime.ignoreList.toggle(word);
  settings.onIgnoreChange?.(word, ignored);
  settings.onRequestIgnore?.(word, ignored);
  return ignored;
}
