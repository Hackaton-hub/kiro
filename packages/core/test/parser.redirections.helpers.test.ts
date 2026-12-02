// Unit tests for the helpers added by the parser-shell-redirections fix.
// Expected values come from design.md (Unit Tests, "Additional unit tests").

import { describe, expect, it } from 'vitest';
import { splitSegments, stripRedirections, tokenize, tokenizeRaw } from '../src/parser.js';
import { legacyTokenize } from './parser.legacy.js';

describe('tokenizeRaw', () => {
  it('keeps quotes, so >"a b" stays one token with its quotes', () => {
    expect(tokenizeRaw('npm i >"a b" x')).toEqual(['npm', 'i', '>"a b"', 'x']);
  });

  it('keeps a quote-leading word with its quotes', () => {
    expect(tokenizeRaw('npm i ">out"')).toEqual(['npm', 'i', '">out"']);
  });
});

describe('tokenize (unchanged output)', () => {
  const cases = [
    'npm   install\treact',
    'npm install "a;b"',
    "pip install 'requests>=2'",
    'echo "a b"',
  ];

  it.each(cases)('equals the legacy tokenize on %j', (segment) => {
    expect(tokenize(segment)).toEqual(legacyTokenize(segment));
  });

  it('keeps the exact values of the existing tokenize tests', () => {
    expect(tokenize('npm   install\treact')).toEqual(['npm', 'install', 'react']);
    expect(tokenize('npm install "a;b"')).toEqual(['npm', 'install', 'a;b']);
    expect(tokenize("pip install 'requests>=2'")).toEqual(['pip', 'install', 'requests>=2']);
    expect(tokenize('echo "a b"')).toEqual(['echo', 'a b']);
  });
});

describe('stripRedirections', () => {
  const rows: Array<{ label: string; input: string[]; expected: string[] }> = [
    { label: 'standalone >| swallows its target', input: ['>|', 'f', 'evil'], expected: ['evil'] },
    { label: 'glued >|f drops only itself', input: ['>|f', 'evil'], expected: ['evil'] },
    { label: 'standalone 2>& swallows its target', input: ['2>&', '1', 'evil'], expected: ['evil'] },
    { label: 'duplication 3<&0 drops only itself', input: ['3<&0', 'lodash'], expected: ['lodash'] },
    { label: 'standalone *>& swallows its target', input: ['*>&', '1'], expected: [] },
    {
      label: 'standalone > swallows exactly one word',
      input: ['lodash', '>', 'out.log', 'evil'],
      expected: ['lodash', 'evil'],
    },
    { label: 'glued >out.log drops one word', input: ['>out.log', 'lodash'], expected: ['lodash'] },
    { label: 'duplication 2>&1 drops one word', input: ['2>&1', 'lodash'], expected: ['lodash'] },
    { label: 'quote-leading word is kept', input: ['">out"', 'lodash'], expected: ['">out"', 'lodash'] },
    { label: 'empty list', input: [], expected: [] },
    { label: 'operator as last word', input: ['lodash', '>'], expected: ['lodash'] },
  ];

  it.each(rows)('$label', ({ input, expected }) => {
    expect(stripRedirections(input)).toEqual(expected);
  });

  it('does not mutate its input', () => {
    const input = ['>', 'f', 'lodash'];
    stripRedirections(input);
    expect(input).toEqual(['>', 'f', 'lodash']);
  });
});

describe('splitSegments: redirection characters that do not split', () => {
  const rows: Array<{ command: string; expected: string[] }> = [
    { command: 'a 2>&1 b', expected: ['a 2>&1 b'] },
    { command: 'a >&2 b', expected: ['a >&2 b'] },
    { command: 'a 3<&0 b', expected: ['a 3<&0 b'] },
    { command: 'a 0<&- b', expected: ['a 0<&- b'] },
    { command: 'a &> b', expected: ['a &> b'] },
    { command: 'a &>> b', expected: ['a &>> b'] },
    { command: 'a >| b', expected: ['a >| b'] },
    { command: 'a 2>| b', expected: ['a 2>| b'] },
    { command: String.raw`a \& b`, expected: [String.raw`a \& b`] },
    { command: String.raw`a \\\& b`, expected: [String.raw`a \\\& b`] },
  ];

  it.each(rows)('keeps $command as one segment', ({ command, expected }) => {
    expect(splitSegments(command)).toEqual(expected);
  });

  it('reads && as one operator, never as two lone & separators', () => {
    expect(splitSegments('a && b')).toEqual(['a', 'b']);
    expect(splitSegments('a&&b')).toEqual(['a', 'b']);
  });
});

describe('splitSegments: inputs that split', () => {
  const rows: Array<{ command: string; expected: string[] }> = [
    { command: String.raw`a \\& b`, expected: [String.raw`a \\`, 'b'] },
    { command: String.raw`a \>| b`, expected: [String.raw`a \>`, 'b'] },
    { command: 'a >>| b', expected: ['a >>', 'b'] },
    { command: String.raw`a \>& b`, expected: [String.raw`a \>`, 'b'] },
    { command: 'a & b', expected: ['a', 'b'] },
    { command: 'a&b', expected: ['a', 'b'] },
    { command: 'a &b', expected: ['a', 'b'] },
    { command: 'a& b', expected: ['a', 'b'] },
    { command: 'a | b', expected: ['a', 'b'] },
    // Escaped pipe still cuts the segment (accepted limit 4.6).
    { command: String.raw`a \| b`, expected: ['a \\', 'b'] },
    { command: 'a >> | b', expected: ['a >>', 'b'] },
  ];

  it.each(rows)('splits $command', ({ command, expected }) => {
    expect(splitSegments(command)).toEqual(expected);
  });
});
