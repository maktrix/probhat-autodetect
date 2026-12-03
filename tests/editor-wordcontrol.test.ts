/**
 * The inline word control: what it offers for a word.
 *
 * The control's decision is pure, so it is tested without a browser. What
 * matters is that each kind of word gets the actions that make sense for it,
 * and nothing more.
 */

import { describe, it, expect } from 'vitest';

import {
  describeWordAction,
  planWordControl,
} from '../src/editor/wordcontrol';

describe('planWordControl', () => {
  it('offers a toggle back to Latin for a converted word', () => {
    const state = planWordControl(
      'গ্রামের',
      0,
      7,
      { from: 0, to: 7, latin: 'g/ram[r', bengali: 'গ্রামের' },
      false,
      false,
    );

    expect(state.actions).toContain('toggle-to-latin');
    expect(state.latin).toBe('g/ram[r');
    expect(state.converted).toBe(true);
    expect(state.toggleReason).toBeUndefined();
  });

  it('offers a toggle to Bangla for a Latin Probhat word', () => {
    const state = planWordControl('g/ram[r', 0, 7, undefined, false, true);

    expect(state.actions).toContain('toggle-to-bangla');
    expect(state.actions).not.toContain('toggle-to-latin');
    expect(state.converted).toBe(false);
    expect(state.toggleReason).toBeUndefined();
  });

  it('offers no toggle for a Latin word the detector does not recognise', () => {
    const state = planWordControl('hello', 0, 5, undefined, false, false);

    expect(state.actions).not.toContain('toggle-to-bangla');
    expect(state.actions).not.toContain('toggle-to-latin');
    expect(state.toggleReason).toBe('not-probhat');
  });

  it('offers no toggle for Bengali that was typed as Bengali', () => {
    const state = planWordControl('গ্রামের', 0, 7, undefined, false, false);

    expect(state.actions).not.toContain('toggle-to-latin');
    expect(state.actions).not.toContain('toggle-to-bangla');
    expect(state.toggleReason).toBe('no-original-latin');
  });

  it('offers no toggle for a protected token', () => {
    const state = planWordControl('example.com', 0, 11, undefined, false, true);

    expect(state.actions).not.toContain('toggle-to-bangla');
    expect(state.toggleReason).toBe('protected');
  });

  it('always offers the ignore action', () => {
    const state = planWordControl('hello', 0, 5, undefined, false, false);
    expect(state.actions).toContain('ignore');
  });

  it('offers un-ignore for a word that is already ignored', () => {
    const state = planWordControl('hello', 0, 5, undefined, true, false);
    expect(state.actions).toContain('unignore');
    expect(state.actions).not.toContain('ignore');
    expect(state.ignored).toBe(true);
  });

  it('keeps the ignore action for a protected token', () => {
    // A URL is never converted, but the user may still want it ignored.
    const state = planWordControl('example.com', 0, 11, undefined, false, false);
    expect(state.actions).toContain('ignore');
  });

  it('puts the ignore action last', () => {
    const state = planWordControl(
      'গ্রামের',
      0,
      7,
      { from: 0, to: 7, latin: 'g/ram[r', bengali: 'গ্রামের' },
      false,
      false,
    );
    expect(state.actions).toEqual(['toggle-to-latin', 'ignore']);
  });
});

describe('describeWordAction', () => {
  it('labels every action', () => {
    const actions = [
      'toggle-to-latin',
      'toggle-to-bangla',
      'ignore',
      'unignore',
    ] as const;

    for (const action of actions) {
      expect(describeWordAction(action).length).toBeGreaterThan(0);
    }
  });

  it('says that the ignore action is permanent', () => {
    expect(describeWordAction('ignore')).toContain('Never convert');
  });
});
