import { describe, expect, it } from 'vitest';
import { parseInstallCommand, splitSegments } from '../src/parser.js';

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
