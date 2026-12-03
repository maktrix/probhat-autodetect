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
 */

import {
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Transaction,
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
  placeholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, invertedEffects } from '@codemirror/commands';
import { highlightSelectionMatches } from '@codemirror/search';

import type { DetectorWordlists } from '../core/detector';
import { isWordBoundary } from '../core/detector';
import { SpanStore } from './spans';
import { planConversion } from './pipeline';
import type { EditorMode } from './decision';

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
 * The editor's shared settings.
 */
export interface EditorSettings {
  /** The wordlists the detector consults. */
  lists: DetectorWordlists;
  /** The editor's operating mode. */
  mode: EditorMode;
  /** Called after each conversion, so the application can show a status. */
  onConversion?: (report: ConversionReport) => void;
}

/**
 * The editor instance and the pieces the application needs.
 */
export interface ProbhatEditor {
  /** The CodeMirror view. */
  view: EditorView;
  /** The converted-span store. */
  spans: SpanStore;
  /** Replace the wordlists, once they have loaded. */
  setWordlists: (lists: DetectorWordlists) => void;
  /** Change the operating mode. */
  setMode: (mode: EditorMode) => void;
  /** The current document text. */
  getText: () => string;
  /** Destroy the editor. */
  destroy: () => void;
}

/**
 * The live settings, reachable from the extension's closures.
 */
interface EditorRuntime {
  lists: DetectorWordlists;
  mode: EditorMode;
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
  };

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        spanStoreField,
        spanHistoryExtension,
        EditorView.lineWrapping,
        placeholder('Type here. Probhat Bangla is converted as you finish each word.'),
        probhatConversionExtension(runtime, settings.onConversion),
        EditorView.theme({
          '&': { height: '100%' },
          '.cm-content': {
            fontFamily: 'var(--font-ui)',
            fontSize: '17px',
            lineHeight: '1.7',
          },
          '.cm-scroller': { overflow: 'auto' },
        }),
        EditorView.contentAttributes.of({ 'aria-label': 'Probhat editor' }),
      ],
    }),
  });

  return {
    view,
    spans: view.state.field(spanStoreField),
    setWordlists: (next) => {
      runtime.lists = next;
    },
    setMode: (next) => {
      runtime.mode = next;
    },
    getText: () => view.state.doc.toString(),
    destroy: () => view.destroy(),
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
  onConversion?: (report: ConversionReport) => void,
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
        onConversion?.({ latin: plan.latin!, bengali: plan.bengali!, from: plan.from });
      }

      return true;
    },
  });
}
