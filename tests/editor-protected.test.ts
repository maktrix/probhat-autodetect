/**
 * Protected tokens and regions: text the auto-converter must never touch.
 *
 * The token protection is deliberately conservative. A token that merely
 * *contains* a dot is not protected — `e.g.` and `Ph.D.` are abbreviations,
 * not hosts, and protecting them would be wrong.
 *
 * The range protection covers code and quotes. Both are recognised from the
 * surrounding document rather than from a token, so these tests check the
 * offsets as much as the classification.
 */

import { describe, it, expect } from 'vitest';

import {
  classifyProtected,
  findCodeBlocks,
  findInlineCode,
  findProtectedRanges,
  findQuotes,
  isProtected,
  isProtectedPosition,
  overlapsProtected,
} from '../src/editor/protected';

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
    expect(classifyProtected('sub.example.co.uk')?.kind).toBe('domain');
  });

  it('protects a host with a port', () => {
    expect(classifyProtected('localhost:8080')?.kind).toBe('domain');
  });

  it('protects a domain with a hyphenated label', () => {
    expect(classifyProtected('my-site.example.com')?.kind).toBe('domain');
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

describe('findCodeBlocks', () => {
  it('finds a fenced code block', () => {
    const text = 'before\n```js\nconst x = 1;\n```\nafter';
    const blocks = findCodeBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe('code-block');
    expect(text.slice(blocks[0]!.from, blocks[0]!.to)).toContain('const x = 1;');
  });

  it('includes the fence markers in the range', () => {
    const text = '```\ncode\n```';
    const blocks = findCodeBlocks(text);
    expect(text.slice(blocks[0]!.from, blocks[0]!.to)).toBe('```\ncode\n```');
  });

  it('finds nothing when there are no fences', () => {
    expect(findCodeBlocks('just prose here')).toEqual([]);
  });

  it('runs an unclosed fence to the end of the text', () => {
    const text = '```\ncode that never ends';
    const blocks = findCodeBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.to).toBe(text.length);
  });

  it('finds two separate blocks', () => {
    const text = '```\na\n```\nmiddle\n```\nb\n```';
    expect(findCodeBlocks(text)).toHaveLength(2);
  });

  it('does not close a short fence with a longer one', () => {
    // The closing fence must be at least as long as the opening one.
    const text = '````\ncode\n```\nstill code\n````';
    const blocks = findCodeBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.to).toBe(text.length);
  });
});

describe('findInlineCode', () => {
  it('finds an inline code span', () => {
    const text = 'call `foo()` now';
    const spans = findInlineCode(text);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.from, spans[0]!.to)).toBe('`foo()`');
  });

  it('finds several inline code spans', () => {
    const text = '`a` and `b`';
    expect(findInlineCode(text)).toHaveLength(2);
  });

  it('finds nothing for a stray backtick', () => {
    // An unclosed backtick is a stray character, not the start of code.
    expect(findInlineCode('a ` b')).toEqual([]);
  });

  it('supports a double-backtick span containing a single backtick', () => {
    const text = '``a ` b``';
    const spans = findInlineCode(text);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.from, spans[0]!.to)).toBe('``a ` b``');
  });

  it('does not treat a run of three backticks as a run of one', () => {
    const text = '`a ``` b`';
    const spans = findInlineCode(text);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.from, spans[0]!.to)).toBe('`a ``` b`');
  });
});

describe('findQuotes', () => {
  it('finds a block quote', () => {
    const text = 'prose\n> quoted line\n> another\nprose';
    const quotes = findQuotes(text);
    const block = quotes.find((q) => q.kind === 'quote');
    expect(block).toBeDefined();
    expect(text.slice(block!.from, block!.to)).toBe('> quoted line\n> another');
  });

  it('finds a double-quoted region', () => {
    const text = 'he said "hello there" and left';
    const quotes = findQuotes(text);
    expect(quotes).toHaveLength(1);
    expect(text.slice(quotes[0]!.from, quotes[0]!.to)).toBe('"hello there"');
  });

  it('does not treat a single quote as quoting', () => {
    // `don't` is ordinary prose, and protecting it would be wrong.
    expect(findQuotes("don't do that")).toEqual([]);
  });

  it('does not protect prose after an unpaired quote', () => {
    expect(findQuotes('he said "hello')).toEqual([]);
  });

  it('finds two double-quoted regions', () => {
    expect(findQuotes('"one" and "two"')).toHaveLength(2);
  });
});

describe('findProtectedRanges', () => {
  it('finds code and quotes together', () => {
    const text = 'a `b` c "d" e\n```\nf\n```';
    const ranges = findProtectedRanges(text);
    expect(ranges.length).toBeGreaterThanOrEqual(3);
  });

  it('returns ranges sorted by offset', () => {
    const text = '"q" `c` ```\nblock\n```';
    const ranges = findProtectedRanges(text);
    for (let i = 1; i < ranges.length; i += 1) {
      expect(ranges[i]!.from).toBeGreaterThanOrEqual(ranges[i - 1]!.from);
    }
  });

  it('finds nothing in ordinary prose', () => {
    expect(findProtectedRanges('just some ordinary prose')).toEqual([]);
  });
});

describe('overlapsProtected', () => {
  it('is true for a range inside a protected region', () => {
    const text = 'call `foo()` now';
    const ranges = findProtectedRanges(text);
    const start = text.indexOf('foo');
    expect(overlapsProtected(ranges, start, start + 3)).toBe(true);
  });

  it('is false for a range outside every protected region', () => {
    const text = 'call `foo()` now';
    const ranges = findProtectedRanges(text);
    expect(overlapsProtected(ranges, 0, 4)).toBe(false);
  });

  it('is false for an empty range', () => {
    const ranges = findProtectedRanges('`x`');
    expect(overlapsProtected(ranges, 1, 1)).toBe(false);
  });
});

describe('isProtectedPosition', () => {
  it('is true inside a protected region', () => {
    const text = 'call `foo()` now';
    const ranges = findProtectedRanges(text);
    expect(isProtectedPosition(ranges, text.indexOf('foo'))).toBe(true);
  });

  it('is false outside every protected region', () => {
    const text = 'call `foo()` now';
    const ranges = findProtectedRanges(text);
    expect(isProtectedPosition(ranges, 0)).toBe(false);
  });
});
