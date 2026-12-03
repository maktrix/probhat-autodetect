import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convert, probhatMap } from '../src/core/converter';

const here = dirname(fileURLToPath(import.meta.url));
const testdataDir = resolve(here, '..', 'testdata');

/**
 * The Phase 0 prompt names `pairs.tsv`; the committed file is `pairs_combined.tsv`.
 * Accept either so the test tracks the ground truth regardless of its name.
 */
const PAIR_FILES = ['pairs.tsv', 'pairs_combined.tsv'];
const pairFile = PAIR_FILES.map((f) => resolve(testdataDir, f)).find((p) => existsSync(p));

if (!pairFile) {
  throw new Error(
    `No pair file found in ${testdataDir}. Looked for: ${PAIR_FILES.join(', ')}`,
  );
}

interface Pair {
  line: number;
  latin: string;
  bengali: string;
}

function loadPairs(file: string): Pair[] {
  const raw = readFileSync(file, 'utf8');
  const pairs: Pair[] = [];

  raw.split('\n').forEach((line, index) => {
    if (!line.trim()) return;

    const tab = line.indexOf('\t');
    if (tab === -1) {
      throw new Error(`${file}:${index + 1} has no tab separator`);
    }

    pairs.push({
      line: index + 1,
      latin: line.slice(0, tab),
      bengali: line.slice(tab + 1),
    });
  });

  return pairs;
}

const pairs = loadPairs(pairFile);

describe('converter ground truth', () => {
  it('loads a non-trivial pair file', () => {
    expect(pairs.length).toBeGreaterThan(100);
  });

  it('every pair has exactly one tab-separated Latin/Bengali split', () => {
    for (const pair of pairs) {
      expect(pair.bengali, `${pairFile}:${pair.line}`).not.toContain('\t');
      expect(pair.latin, `${pairFile}:${pair.line}`).not.toContain('\t');
    }
  });

  it.each(pairs.map((p) => [p.line, p.latin, p.bengali] as const))(
    'line %i converts correctly',
    (_line, latin, bengali) => {
      expect(convert(latin)).toBe(bengali);
    },
  );
});

describe('convert: failures are reported, never silently patched', () => {
  it('reports the full set of mismatches as an inspection table', () => {
    const failures = pairs
      .map((pair) => ({ ...pair, actual: convert(pair.latin) }))
      .filter((pair) => pair.actual !== pair.bengali);

    if (failures.length > 0) {
      const table = failures
        .map(
          (f) =>
            `line ${f.line}\n  latin:   ${JSON.stringify(f.latin)}` +
            `\n  expected:${JSON.stringify(f.bengali)}` +
            `\n  actual:  ${JSON.stringify(f.actual)}`,
        )
        .join('\n\n');

      throw new Error(
        `${failures.length} of ${pairs.length} pairs failed.\n` +
          `Neither probhat-map.json nor the pair file was modified.\n\n` +
          table,
      );
    }

    expect(failures).toHaveLength(0);
  });
});

describe('convert: core behaviour', () => {
  it('returns an empty string for empty input', () => {
    expect(convert('')).toBe('');
  });

  it('is deterministic', () => {
    const sample = 'In/q/rji* o Exane quI BaIb]n janalar pax[ bs[ b<S/ti q[KCil';
    expect(convert(sample)).toBe(convert(sample));
  });

  it('normalizes output to Unicode NFC', () => {
    const result = convert('ykake s[I kutir[ bs[ VSi Aq/Buf sb pu>Fi paT krf[n');
    expect(result).toBe(result.normalize('NFC'));
  });

  it('emits the hasanta in place of its keystroke', () => {
    // `/` -> ্ lands exactly where the keystroke was; NFC reorders it into
    // the canonical ক্র conjunct form.
    expect(convert('g/ram')).toBe('গ্রাম');
  });

  it('resolves shifted keys ahead of unshifted ones', () => {
    // & -> ঞ (shifted), not the unshifted & fallback
    expect(convert('&')).toBe('ঞ');
    // { -> ৈ, } -> ৌ
    expect(convert('{')).toBe('ৈ');
    expect(convert('}')).toBe('ৌ');
  });

  it('passes through characters absent from the map', () => {
    // Only characters with no keymap entry survive unchanged. `convert` has no
    // notion of "English" — every mapped letter is transliterated, which is
    // exactly why a separate detector (Phase 2) is needed to decide *whether*
    // a word should be converted at all.
    expect(convert('a1!')).toBe('া১!');
    expect(convert('~@#%^()_+')).toBe('~@#%^()_+');
    expect(convert('   ')).toBe('   ');
  });

  it('converts mapped letters even when they spell real English', () => {
    expect(convert('hello')).toBe('হীললও');
    expect(convert('world')).toBe('ূওরলড');
  });

  it('leaves already-Bengali text untouched', () => {
    const bengali = 'আমি বাংলায় লিখছি';
    expect(convert(bengali)).toBe(bengali);
  });
});

describe('probhat map', () => {
  it('exposes the imported ground truth without modification', () => {
    expect(probhatMap.name).toBe('Probhat');
    expect(Object.keys(probhatMap.unshifted).length).toBeGreaterThan(0);
    expect(Object.keys(probhatMap.shifted).length).toBeGreaterThan(0);
  });

  it('has no key present in both the shifted and unshifted tables', () => {
    const overlap = Object.keys(probhatMap.unshifted).filter(
      (k) => k in probhatMap.shifted,
    );
    expect(overlap).toEqual([]);
  });
});
