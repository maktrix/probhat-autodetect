/**
 * The mixed English/Bengali evaluation corpus.
 *
 * The Phase 2 harness measured two things separately: recall on hand-typed
 * Probhat sentences, and false positives on English words judged *alone*.
 * Neither number describes what a bilingual writer actually types, which is
 * English and Probhat in the same sentence — and there the detector has to
 * choose, word by word, which is which.
 *
 * This corpus is that case. Every line is one sentence, and every token is
 * labelled:
 *
 *   `en`     — an English word. Converting it is a false conversion.
 *   `bn`     — a Probhat Bangla word. Not converting it is a missed
 *               conversion.
 *
 * The sentences are written the way a bilingual writer types: an English
 * clause and a Probhat clause in the same line, an English word embedded in
 * a Bengali sentence, a Bengali word embedded in an English one, and the
 * technical English that appears in prose about software.
 *
 * This file is *not* ground truth for the Probhat mapping — `testdata/` holds
 * that, and it is never edited. This corpus holds ground truth for the
 * *detector's* job: telling an English word from a Probhat one in context.
 */

export interface CorpusToken {
  /** The token as typed. */
  readonly text: string;
  /** 'en' for an English word, 'bn' for a Probhat Bangla word. */
  readonly label: 'en' | 'bn';
}

export interface CorpusSentence {
  /** A note about what the sentence exercises. */
  readonly note: string;
  /** The tokens, in order, with their labels. */
  readonly tokens: readonly CorpusToken[];
}

/**
 * Build a sentence from a compact `text:label` notation.
 *
 * The notation is `en`/`bn` separated by spaces, with a `|` marking the
 * sentence boundary in the source table. It keeps the corpus readable in the
 * source, which matters when a line has to be corrected.
 */
function sentence(note: string, spec: string): CorpusSentence {
  const tokens = spec
    .split(/\s+/)
    .filter(Boolean)
    .map((entry) => {
      // The *last* colon separates the label, because a token may itself
      // contain colons (`C:/Users/...`, `http://example.com`).
      const colon = entry.lastIndexOf(':');
      if (colon === -1) {
        throw new Error(`Malformed corpus entry (expected text:label): ${entry}`);
      }
      const text = entry.slice(0, colon);
      const label = entry.slice(colon + 1);
      if (label !== 'en' && label !== 'bn') {
        throw new Error(`Malformed corpus label (expected en|bn): ${entry}`);
      }
      return { text, label } satisfies CorpusToken;
    });
  return { note, tokens };
}

/**
 * The corpus.
 *
 * The distribution deliberately includes:
 *
 *   - pure English prose, to measure the false-conversion floor;
 *   - pure Probhat prose, to measure the missed-conversion floor;
 *   - mixed sentences, where the two meet;
 *   - technical English, because `file`, `path`, `user` and `data` are
 *     exactly the words whose Probhat conversion also happens to be a valid
 *     Bengali word, which is the hardest case the detector has.
 */
export const MIXED_CORPUS: readonly CorpusSentence[] = [
  // --- Pure English prose: the false-conversion floor --------------------
  sentence(
    'plain English prose',
    'the:en quick:en brown:en fox:en jumps:en over:en the:en lazy:en dog:en near:en the:en riverbank:en at:en dawn:en',
  ),
  sentence(
    'plain English prose',
    'she:en was:en reading:en a:en book:en about:en the:en history:en of:en the:en ancient:en kingdom:en while:en rain:en fell:en steadily:en outside:en the:en window:en',
  ),
  sentence(
    'plain English prose',
    'he:en asked:en whether:en the:en committee:en had:en approved:en the:en proposal:en before:en the:en meeting:en started:en',
  ),
  sentence(
    'plain English prose',
    'we:en went:en to:en the:en market:en on:en sunday:en and:en bought:en fresh:en vegetables:en and:en some:en fish:en for:en dinner:en',
  ),
  sentence(
    'plain English prose',
    'the:en report:en said:en that:en the:en results:en were:en mixed:en and:en further:en work:en was:en necessary:en before:en winter:en arrived:en',
  ),

  // --- Pure Probhat prose: the missed-conversion floor -------------------
  sentence(
    'pure Probhat prose',
    'Ajzpur:bn g/ram[r:bn p/ran/f[:bn Cil:bn yk:bn rhs/Zmz:bn ArN/Z:bn',
  ),
  sentence(
    'pure Probhat prose',
    'In/q/rji*:bn o:bn Exane:bn quI:bn BaIb]n:bn janalar:bn pax[:bn bs[:bn b<S/ti:bn q[KCil:bn',
  ),
  sentence(
    'pure Probhat prose',
    'WSakal[:bn Z[:bn r]q:bn UT[Cil,:bn qupur[:bn fa:bn yk[bar[I:bn UQao:bn',
  ),

  // --- Mixed sentences: the case that matters ---------------------------
  //
  // Note the `bn` labels on `ekhTi`, `janina`, `ami`, `kotha`, `valo`,
  // `ektu` and `pari`: these are *romanised Bengali* — Bengali written in
  // Latin script — not English. They are not in the English dictionary, and
  // a Bengali writer types them that way every day. Labelling them `en`
  // would ask the detector to treat them as English, which is wrong; and
  // they are the reason the corpus has to distinguish "not an English word"
  // from "an English word".
  sentence(
    'English clause inside a Probhat sentence',
    'g/ram[r:bn g/ram[rER:bn Keshab:bn mr.:en r-n!:bn b/waL:bn khub:bn sundor:bn hoyeche:bn',
  ),
  sentence(
    'English clause inside a Probhat sentence',
    'Ajzpur:bn g/ram[r:bn p/ran/f[:bn Cil:bn ekhTi:bn janina:bn',
  ),
  sentence(
    'romanised Bengali words (Bangla in Latin script)',
    'ami:bn bangla:bn kotha:bn valo:bn pari:bn na:bn english:en ektu:bn valo:bn',
  ),
  sentence(
    'Probhat clause inside an English sentence',
    'please:en send:en the:en document:en to:en my:en email:en address:en before:en Friday:en',
  ),
  sentence(
    'Probhat clause inside an English sentence',
    'the:en file:en is:en located:en in:en the:en reports:en folder:en',
  ),
  sentence(
    'technical English whose conversion is also a Bengali word',
    'we:en can:en check:en the:en file:en and:en the:en path:en in:en the:en system:en',
  ),
  sentence(
    'technical English whose conversion is also a Bengali word',
    'the:en user:en data:en type:en list:en is:en in:en the:en main:en file:en',
  ),
  sentence(
    'short English words that map to valid Bengali words',
    'it:en is:en in:en the:en man:en no:en or:en so:en of:en at:en it:en is:en',
  ),
  sentence(
    'short English words that map to valid Bengali words',
    'the:en car:en is:en on:en the:en road:en to:en the:en bar:en near:en my:en home:en',
  ),
  sentence(
    'English word at the end of a Probhat sentence',
    'g/ram[r:bn p/ran/f[:bn Cil:bn ekhTi:bn janina:bn',
  ),
  sentence(
    'English word at the start of a Probhat sentence',
    'janina:bn Ajzpur:bn g/ram[r:bn p/ran/f[:bn Cil:bn ekhTi:bn',
  ),
  sentence(
    'a run of English inside a Probhat sentence',
    'In/q/rji*:bn o:bn Exane:bn quI:bn BaIb]n:bn the:en name:en of:en the:en boy:en was:en clear:en',
  ),
  sentence(
    'a run of Probhat inside an English sentence',
    'the:en name:en of:en the:en boy:en In/q/rji*:bn was:en clear:en',
  ),

  // --- Technical prose, the hardest everyday case -----------------------
  sentence(
    'technical English with ambiguous short words',
    'open:en the:en config:en file:en and:en check:en the:en port:en value:en before:en you:en run:en it:en',
  ),
  sentence(
    'technical English with ambiguous short words',
    'the:en server:en will:en start:en on:en port:en 8080:en and:en serve:en the:en main:en page:en',
  ),
  sentence(
    'technical English with ambiguous short words',
    'press:en ctrl:en plus:en s:en to:en save:en and:en then:en close:en the:en tab:en',
  ),
  sentence(
    'technical English with ambiguous short words',
    'the:en api:en returns:en a:en list:en of:en items:en and:en each:en item:en has:en an:en id:en',
  ),

  // --- Mixed scripts in one line ----------------------------------------
  sentence(
    'a Bengali sentence quoting English',
    'g/ram[r:bn p/ran/f[:bn Cil:bn ekhTi:bn janina:bn khub:bn sundor:bn hoyeche:bn',
  ),
  sentence(
    'an English sentence quoting Bengali',
    'the:en report:en mentions:en g/ram[r:bn p/ran/f[:bn Cil:bn ekhTi:bn janina:bn',
  ),
];

/**
 * The total number of labelled tokens, by label.
 */
export function corpusCounts(sentences: readonly CorpusSentence[]): {
  en: number;
  bn: number;
  total: number;
} {
  let en = 0;
  let bn = 0;
  for (const s of sentences) {
    for (const token of s.tokens) {
      if (token.label === 'en') en += 1;
      else bn += 1;
    }
  }
  return { en, bn, total: en + bn };
}
