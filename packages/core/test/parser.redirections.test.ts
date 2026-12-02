import { describe, expect, it } from 'vitest';
import { parseInstallCommand, splitSegments } from '../src/parser.js';
import { legacyParseInstallCommand } from './parser.legacy.js';

interface Row {
  /** Requirement ids from bugfix.md. */
  req: string;
  command: string;
  names: string[];
  /** Expected `splitSegments` output, for `&` and `>|` rows. */
  segments?: string[];
  /**
   * Expected `rawCommand` of each returned ref, in order. Defaults to the whole
   * command for single-segment rows.
   */
  raw?: string[];
}

const EXPLORATION_ROWS: Row[] = [
  { req: '1.1 / 2.6', command: 'pnpm install --frozen-lockfile 2>&1', names: [] },
  { req: '1.2', command: 'npm install lodash 2>&1', names: ['lodash'] },
  { req: '1.3', command: 'npm i lodash > out.log', names: ['lodash'] },
  { req: '1.3', command: 'npm i lodash < in.txt', names: ['lodash'] },
  {
    req: '1.3',
    command: 'npm i lodash &> all.log',
    names: ['lodash'],
    segments: ['npm i lodash &> all.log'],
  },
  { req: '1.4', command: 'npm i lodash >out.log 2> err.log', names: ['lodash'] },
  {
    req: '1.5',
    command: 'npm i lodash & echo done',
    names: ['lodash'],
    segments: ['npm i lodash', 'echo done'],
    raw: ['npm i lodash'],
  },
  {
    req: '1.8',
    command: 'npm i lodash&echo done',
    names: ['lodash'],
    segments: ['npm i lodash', 'echo done'],
    raw: ['npm i lodash'],
  },
  { req: '1.6', command: 'npm i lodash *> out.log', names: ['lodash'] },
  { req: '1.6', command: 'npm i lodash *>> out.log', names: ['lodash'] },
  { req: '1.7 / 2.4', command: 'npm i > out.log lodash', names: ['lodash'] },
  { req: '2.1', command: 'npm i lodash >"my log.txt"', names: ['lodash'] },
  { req: '2.1', command: "npm i lodash 2>'err log.txt'", names: ['lodash'] },
  { req: '2.7', command: 'npm i lodash >', names: ['lodash'] },
  { req: '2.7', command: 'npm i lodash 2>', names: ['lodash'] },
  { req: '2.8', command: 'npm i 2>&1 lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i >&2 lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i *>&1 lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i 0<&- lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i 3<&0 lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i 3<&0 4<&1 lodash', names: ['lodash'] },
  { req: '2.8', command: 'npm i *>&1 *>&2 lodash', names: ['lodash'] },
  {
    req: '1.9 / 2.2 / 2.5',
    command: 'npm i >| out.log evil',
    names: ['evil'],
    segments: ['npm i >| out.log evil'],
  },
  {
    req: '1.9 / 2.1 / 2.2',
    command: 'npm i >|out.log evil',
    names: ['evil'],
    segments: ['npm i >|out.log evil'],
  },
  {
    req: '1.9 / 2.2',
    command: 'npm i 2>| out.log evil',
    names: ['evil'],
    segments: ['npm i 2>| out.log evil'],
  },
  { req: '2.2', command: 'npm i 2>& 1 evil', names: ['evil'] },
  { req: '2.2', command: 'npm i 2>& evil', names: [] },
  { req: '2.2', command: 'npm i >& out.log evil', names: ['evil'] },
  { req: '2.2', command: 'npm i *>& 1 lodash', names: ['lodash'] },
  { req: '2.2', command: 'npm i <& 3 evil', names: ['evil'] },
  { req: '2.2', command: 'npm i 0<& evil', names: [] },
  { req: '2.7', command: 'npm i >|', names: [], segments: ['npm i >|'] },
  { req: '2.7', command: 'npm i lodash >|', names: ['lodash'], segments: ['npm i lodash >|'] },
  { req: '2.7', command: 'npm i 2>&', names: [] },
  { req: '2.5 / 3.4', command: 'a >|| b', names: [], segments: ['a >|', 'b'] },
  {
    req: '2.5 / 3.4',
    command: 'npm i >| f | npm i evil',
    names: ['evil'],
    segments: ['npm i >| f', 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '2.5 / 3.4',
    command: 'npm i >| f && npm i evil',
    names: ['evil'],
    segments: ['npm i >| f', 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '2.5 / 3.8',
    command: String.raw`echo \>& npm i evil`,
    names: ['evil'],
    segments: [String.raw`echo \>`, 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '2.5 / 3.8',
    command: String.raw`npm i \\& evil`,
    names: [String.raw`\\`],
    segments: [String.raw`npm i \\`, 'evil'],
    raw: [String.raw`npm i \\`],
  },
  {
    req: '1.9 / 2.5',
    command: 'npm i lodash>|out.log',
    names: ['lodash>|out.log'],
    segments: ['npm i lodash>|out.log'],
  },
  {
    req: '1.9 / 2.5',
    command: 'npm i lodash>| evil',
    names: ['lodash>|', 'evil'],
    segments: ['npm i lodash>| evil'],
  },
  { req: 'bypass', command: '2>&1 npm i x', names: ['x'] },
  { req: 'bypass', command: '> log npm i x', names: ['x'] },
  { req: 'bypass', command: 'npm 2>&1 install x', names: ['x'] },
  { req: 'bypass', command: 'sudo > f npm i x', names: ['x'] },
  { req: 'bypass', command: 'npm i --registry > f https://r.example x', names: ['x'] },
];

describe('parser redirections: bug condition exploration (task 1)', () => {
  it.each(EXPLORATION_ROWS)('[$req] $command', (row) => {
    const refs = parseInstallCommand(row.command, 'hook');
    expect(refs.map((ref) => ref.name)).toEqual(row.names);

    if (row.segments !== undefined) {
      expect(splitSegments(row.command)).toEqual(row.segments);
    }

    const expectedRaw = row.raw ?? row.names.map(() => row.command);
    expect(refs.map((ref) => ref.rawCommand)).toEqual(expectedRaw);
  });
});

// ---------------------------------------------------------------------------
// Task 2: preservation. Every expected value below was observed on the
// unfixed parser (and is equal to the frozen legacy oracle). These tests pass
// before the fix and must still pass after it.
// ---------------------------------------------------------------------------

function checkRow(row: Row): void {
  const refs = parseInstallCommand(row.command, 'hook');
  expect(refs.map((ref) => ref.name)).toEqual(row.names);
  if (row.segments !== undefined) {
    expect(splitSegments(row.command)).toEqual(row.segments);
  }
  const expectedRaw = row.raw ?? row.names.map(() => row.command);
  expect(refs.map((ref) => ref.rawCommand)).toEqual(expectedRaw);
}

const VERSION_ROWS: { command: string; version: string }[] = [
  { command: 'pip install requests>=2.0', version: '>=2.0' },
  { command: 'pip install requests<2.0', version: '<2.0' },
  { command: 'pip install requests<=2.0', version: '<=2.0' },
  { command: 'pip install requests~=2.0', version: '~=2.0' },
  { command: 'pip install requests!=2.0', version: '!=2.0' },
  { command: 'pip install requests[socks]>=2', version: '>=2' },
];

const PRESERVATION_ROWS: Row[] = [
  // 3.2: a word that starts with a quote is a plain word.
  { req: '3.2', command: 'npm i ">out"', names: ['>out'] },
  { req: '3.2', command: 'npm i ">"=1', names: ['">"=1'] },
  // 3.3: quoted `&`, `>` and `>|` are literal text.
  { req: '3.3', command: 'npm i "a&b"', names: ['a&b'], segments: ['npm i "a&b"'] },
  { req: '3.3', command: "npm i 'x>y'", names: ['x>y'] },
  { req: '3.3', command: 'npm i ">|" evil', names: ['>|', 'evil'], segments: ['npm i ">|" evil'] },
  {
    req: '3.3 / 3.4',
    command: 'npm i lodash ">"| npm i evil',
    names: ['lodash', '>', 'evil'],
    segments: ['npm i lodash ">"', 'npm i evil'],
    raw: ['npm i lodash ">"', 'npm i lodash ">"', 'npm i evil'],
  },
  // Non-regression guard: `2>&1` is consumed as the `--registry` value today.
  { req: 'bypass guard', command: 'npm i --registry 2>&1 https://r.example x', names: ['x'] },
  // 3.4: existing separators.
  { req: '3.4', command: 'a && b', names: [], segments: ['a', 'b'] },
  { req: '3.4', command: 'a || b', names: [], segments: ['a', 'b'] },
  { req: '3.4', command: 'a ; b', names: [], segments: ['a', 'b'] },
  { req: '3.4', command: 'a | b', names: [], segments: ['a', 'b'] },
  { req: '3.4', command: 'a >> | b', names: [], segments: ['a >>', 'b'] },
  { req: '3.4', command: 'a >>| b', names: [], segments: ['a >>', 'b'] },
  // 3.5: already correct.
  { req: '3.5', command: 'pnpm add left-pad 2>/dev/null', names: ['left-pad'] },
  // 3.8: escaped `&` is literal; a `|` after an escaped `>` or in `>>|`, `>&|`, `<>|` is a pipe.
  {
    req: '3.8',
    command: String.raw`npm i \& evil`,
    names: [String.raw`\&`, 'evil'],
    segments: [String.raw`npm i \& evil`],
  },
  {
    req: '3.8',
    command: String.raw`echo \>| npm i evil`,
    names: ['evil'],
    segments: [String.raw`echo \>`, 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '3.8',
    command: 'echo >>| npm i evil',
    names: ['evil'],
    segments: ['echo >>', 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '3.8',
    command: 'echo >&| npm i evil',
    names: ['evil'],
    segments: ['echo >&', 'npm i evil'],
    raw: ['npm i evil'],
  },
  {
    req: '3.8',
    command: 'echo <>| npm i evil',
    names: ['evil'],
    segments: ['echo <>', 'npm i evil'],
    raw: ['npm i evil'],
  },
  // 4.1: a redirection glued to a package name stays one word (fail-closed).
  { req: '4.1', command: 'npm i lodash>out.log', names: ['lodash>out.log'] },
];

// 4.2 to 4.10: open bypasses, pinned as documentation. A future fix flips them on purpose.
const OPEN_BYPASS_ROWS: Row[] = [
  // 4.2 closed by bug S1: a newline now separates commands.
  { req: '4.2', command: 'cd app\nnpm i evil', names: ['evil'], segments: ['cd app', 'npm i evil'], raw: ['npm i evil'] },
  { req: '4.3', command: '(npm i evil)', names: [] },
  { req: '4.4', command: 'echo $(npm i evil)', names: [] },
  { req: '4.5', command: 'echo `npm i evil`', names: [] },
  {
    req: '4.6',
    command: String.raw`npm i \| evil`,
    names: ['\\'],
    segments: ['npm i \\', 'evil'],
    raw: ['npm i \\'],
  },
  {
    req: '4.6',
    command: String.raw`npm i \; evil`,
    names: ['\\'],
    segments: ['npm i \\', 'evil'],
    raw: ['npm i \\'],
  },
  { req: '4.7', command: 'time npm i evil', names: [] },
  { req: '4.7', command: 'env npm i evil', names: [] },
  { req: '4.7', command: 'nohup npm i evil', names: [] },
  { req: '4.8', command: '{ npm i evil; }', names: [], segments: ['{ npm i evil', '}'] },
  { req: '4.8', command: 'if true; then npm i evil; fi', names: [], segments: ['if true', 'then npm i evil', 'fi'] },
  { req: '4.9', command: '{fd}>log npm i evil', names: [] },
  { req: '4.10', command: 'echo <(npm i evil)', names: [] },
  { req: '4.10', command: 'cat >(npm i evil)', names: [] },
];

// (a) fail-closed limits: extra words are allowed, `evil` is never hidden.
const FAIL_CLOSED_COMMANDS = [
  'npm i lodash <<EOF evil',
  'npm i <(echo x) evil',
  'npm i {fd}>out evil',
  'npm i lodash\nnpm i evil',
];

describe('parser redirections: preservation units (task 2)', () => {
  it.each(VERSION_ROWS)('[3.1] $command keeps name and version', ({ command, version }) => {
    const refs = parseInstallCommand(command, 'hook');
    expect(refs.map((ref) => ({ name: ref.name, version: ref.version }))).toEqual([
      { name: 'requests', version },
    ]);
    expect(refs).toEqual(legacyParseInstallCommand(command, 'hook'));
  });

  it.each(PRESERVATION_ROWS)('[$req] $command', (row) => {
    checkRow(row);
  });

  it('[4.1] the glued form equals the legacy output', () => {
    const command = 'npm i lodash>out.log';
    expect(parseInstallCommand(command, 'hook')).toEqual(legacyParseInstallCommand(command, 'hook'));
  });

  it.each(FAIL_CLOSED_COMMANDS)('[4.1 (a)] %j never hides evil', (command) => {
    const names = parseInstallCommand(command, 'hook').map((ref) => ref.name);
    expect(names).toContain('evil');
  });
});

describe('parser redirections: preservation of documented open bypasses (task 2)', () => {
  it.each(OPEN_BYPASS_ROWS)('[$req] $command', (row) => {
    checkRow(row);
  });
});
