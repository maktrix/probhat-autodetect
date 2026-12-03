/**
 * Protected tokens: text the auto-converter must never touch.
 *
 * The protection is deliberately conservative. A token that merely *contains*
 * a dot is not protected — `e.g.` and `Ph.D.` are abbreviations, not hosts,
 * and protecting them would be wrong.
 */

import { describe, it, expect } from 'vitest';

import { classifyProtected, isProtected } from '../src/editor/protected';

describe('classifyProtected', () => {
  it('protects a URL with a scheme', () => {
    const token = 'https://example.com/path';
    expect(classifyProtected(token)).toEqual({ text: token, kind: 'url' });
  });

  it('protects a URL with any scheme', () => {
    for (const token of ['ftp://host', 'http://a.b', 'file://tmp/x']) {
      expect(classifyProtected(token)?.kind, token).toBe('url');
    }
  });

  it('protects a www host as a URL', () => {
    const token = 'www.example.com';
    expect(classifyProtected(token)).toEqual({ text: token, kind: 'url' });
  });

  it('protects an email address', () => {
    const token = 'user.name+tag@example.co.uk';
    expect(classifyProtected(token)).toEqual({ text: token, kind: 'email' });
  });

  it('protects a domain', () => {
    const token = 'example.com';
    expect(classifyProtected(token)).toEqual({ text: token, kind: 'domain' });
  });

  it('protects a multi-label domain', () => {
    const token = 'sub.example.co.uk';
    expect(classifyProtected(token)?.kind).toBe('domain');
  });

  it('protects a host with a port', () => {
    const token = 'localhost:8080';
    expect(classifyProtected(token)?.kind).toBe('domain');
  });

  it('protects a domain with a hyphenated label', () => {
    const token = 'my-site.example.com';
    expect(classifyProtected(token)?.kind).toBe('domain');
  });

  it('does not protect an ordinary word', () => {
    for (const token of ['hello', 'world', 'Bangla', 'na']) {
      expect(classifyProtected(token), token).toBeNull();
    }
  });

  it('does not protect a dotted abbreviation', () => {
    // The TLD is one letter, so these are abbreviations, not domains.
    for (const token of ['e.g.', 'i.e.', 'Ph.D.', 'U.S.A.']) {
      expect(classifyProtected(token), token).toBeNull();
    }
  });

  it('does not protect a word with a trailing full stop', () => {
    expect(classifyProtected('word.')).toBeNull();
  });

  it('does not protect a bare host without a dot', () => {
    expect(classifyProtected('localhost')).toBeNull();
  });

  it('does not protect a one-letter TLD', () => {
    expect(classifyProtected('example.c')).toBeNull();
  });

  it('does not protect an email without a dot in the domain', () => {
    expect(classifyProtected('user@host')).toBeNull();
  });

  it('does not protect an empty token', () => {
    expect(classifyProtected('')).toBeNull();
  });

  it('does not protect a token with a trailing dot', () => {
    // `example.com.` is a sentence ending, but the token as the tokenizer
    // produces it has the dot stripped, so it is not this function's job.
    expect(classifyProtected('example.com.')).toBeNull();
  });
});

describe('isProtected', () => {
  it('is true for a protected token', () => {
    expect(isProtected('example.com')).toBe(true);
    expect(isProtected('https://example.com')).toBe(true);
    expect(isProtected('a@b.com')).toBe(true);
  });

  it('is false for ordinary prose', () => {
    expect(isProtected('hello')).toBe(false);
    expect(isProtected('e.g.')).toBe(false);
  });
});
