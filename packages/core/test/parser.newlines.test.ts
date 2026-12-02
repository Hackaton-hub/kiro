import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseInstallCommand, splitSegments } from '../src/parser.js';
import { structuredSegment } from './parser.generators.js';

// Bug S1: a newline outside quotes separates two commands, and a line
// continuation (`\` or PowerShell backtick before a newline) never hides an install.

const names = (command: string): string[] => parseInstallCommand(command, 'hook').map((ref) => ref.name);

describe('splitSegments: newlines', () => {
  it.each(['\n', '\r\n', '\r'])('splits on %j like ";"', (nl) => {
    const command = `echo start${nl}npm i demo-ghost-lib`;
    expect(splitSegments(command)).toEqual(['echo start', 'npm i demo-ghost-lib']);
    expect(parseInstallCommand(command, 'hook')).toEqual(parseInstallCommand('echo start; npm i demo-ghost-lib', 'hook'));
  });

  it('keeps the raw command of the install line only', () => {
    const refs = parseInstallCommand('cd app\nnpm i evil', 'hook');
    expect(refs.map((r) => [r.name, r.rawCommand])).toEqual([['evil', 'npm i evil']]);
  });

  it.each([
    ['double quotes', 'echo "a\nnpm i evil"'],
    ['single quotes', "echo 'a\nnpm i evil'"],
    ['CRLF in quotes', 'echo "a\r\nnpm i evil"'],
  ])('does not split on a newline inside %s', (_name, command) => {
    expect(splitSegments(command)).toHaveLength(1);
    expect(names(command)).toEqual([]);
  });

  it('splits again after a closed quote', () => {
    expect(names("echo 'a\nb'\nnpm i evil")).toEqual(['evil']);
  });

  it('treats a newline after an escaped backslash as a separator', () => {
    expect(names('echo a\\\\\nnpm i evil')).toEqual(['evil']);
  });
});

describe('splitSegments: line continuations never hide an install', () => {
  describe.each([
    ['backslash', '\\'],
    ['PowerShell backtick', '`'],
  ])('%s', (_name, mark) => {
    describe.each(['\n', '\r\n', '\r'])('before %j', (nl) => {
      it('npm i <cont>evil finds evil', () => {
        expect(names(`npm i ${mark}${nl}evil`)).toEqual(['evil']);
      });
      it('npm i lodash <cont>  evil finds lodash and evil', () => {
        expect(names(`npm i lodash ${mark}${nl}  evil`)).toEqual(['lodash', 'evil']);
      });
      it('cd C:\\dir<cont>npm i evil finds evil', () => {
        expect(names(`cd C:\\dir${mark}${nl}npm i evil`)).toEqual(['evil']);
      });
      it('a chain of continuations keeps every package', () => {
        expect(names(`npm i a ${mark}${nl} b ${mark}${nl} c`)).toEqual(['a', 'b', 'c']);
      });
    });
  });
});

describe('splitSegments: newline property', () => {
  // No quote, backslash, backtick or line break, so the join can only act as a separator.
  const safeText = fc.stringMatching(/^[a-z0-9 ;&|=@<>.\-]{0,20}$/);
  const piece = fc.oneof(structuredSegment.map((s) => s.segment), safeText);
  const commandArb = fc
    .array(fc.tuple(piece, fc.constantFrom(' && ', ' || ', ' ; ', ' | ', ' & ')), { minLength: 1, maxLength: 3 })
    .map((parts) => parts.map(([p, j], i) => (i === 0 ? p : `${j}${p}`)).join(''));

  it('joining two unquoted commands with a newline equals analysing them separately', () => {
    fc.assert(
      fc.property(commandArb, commandArb, fc.constantFrom('\n', '\r\n', '\r'), (a, b, nl) => {
        expect(parseInstallCommand(`${a}${nl}${b}`, 'hook')).toEqual([
          ...parseInstallCommand(a, 'hook'),
          ...parseInstallCommand(b, 'hook'),
        ]);
      }),
      { numRuns: 200 },
    );
  });
});

// A quote inside a `#` comment opens nothing, so it cannot swallow the next line.
describe('splitSegments: quotes in # comments never hide an install', () => {
  it.each(["# don't do this\nnpm i evil", "# don't\nnpm i evil\n# won't", 'ls # say "hi\r\nnpm i evil', "# it's\\\nnpm i evil"])(
    'finds evil in %j',
    (command) => {
      expect(names(command)).toContain('evil');
    },
  );

  it('keeps the cmd reading, where # is ordinary text', () => {
    expect(names('echo # & npm i evil')).toEqual(['evil']);
    expect(names('echo # "a|b" & npm i evil')).toContain('evil');
  });

  it('does not treat a # inside a word or a quote as a comment', () => {
    expect(names('npm i pkg#tag')).toEqual(['pkg#tag']);
    expect(splitSegments("echo '# a\nnpm i evil'")).toHaveLength(1);
  });
});
