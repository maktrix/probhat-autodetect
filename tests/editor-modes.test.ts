/**
 * The editor's operating modes and the switcher that cycles them.
 */

import { describe, it, expect } from 'vitest';

import {
  EDITOR_MODES,
  MODE_LABELS,
  describeMode,
  nextMode,
} from '../src/editor/modes';
import type { EditorMode } from '../src/editor/modes';

describe('EDITOR_MODES', () => {
  it('lists the three modes in switcher order', () => {
    expect(EDITOR_MODES).toEqual(['auto', 'always-bangla', 'always-english']);
  });

  it('labels every mode', () => {
    for (const mode of EDITOR_MODES) {
      expect(MODE_LABELS[mode], mode).toBeTruthy();
    }
  });
});

describe('nextMode', () => {
  it('cycles from auto to always-bangla', () => {
    expect(nextMode('auto')).toBe('always-bangla');
  });

  it('cycles from always-bangla to always-english', () => {
    expect(nextMode('always-bangla')).toBe('always-english');
  });

  it('wraps around from always-english to auto', () => {
    expect(nextMode('always-english')).toBe('auto');
  });

  it('returns to the starting mode after a full cycle', () => {
    let mode: EditorMode = 'auto';
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      mode = nextMode(mode);
      seen.push(mode);
    }
    expect(seen).toEqual(['always-bangla', 'always-english', 'auto']);
  });
});

describe('describeMode', () => {
  it('describes every mode', () => {
    for (const mode of EDITOR_MODES) {
      expect(describeMode(mode), mode).toBeTruthy();
    }
  });

  it('says that auto converts Probhat words', () => {
    expect(describeMode('auto')).toContain('converted');
  });

  it('says that always-english converts nothing', () => {
    expect(describeMode('always-english')).toContain('Nothing is converted');
  });

  it('says that always-bangla converts everything eligible', () => {
    expect(describeMode('always-bangla')).toContain('converted');
  });
});
