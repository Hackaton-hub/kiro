import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check } from '../src/check.js';
import type { CheckContext, PackageRef, Verdict } from '../src/types.js';

// Resolved from this file so the test works from the repo root or packages/core.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VERDICTS = path.join(ROOT, 'demo', 'verdicts');
const FIXTURES = path.join(ROOT, 'demo', 'fixtures');

const NAMES = [
  'npm__demo-ghost-lib',
  'npm__demo-healthy-lib',
  'npm__demo-possessed-lib',
  'npm__demo-snooper-lib',
];

const ctx: CheckContext = {
  now: new Date('2026-11-30T00:00:00Z'),
  offline: true,
  timeoutMs: 4000,
  fixturesDir: FIXTURES,
};

describe('demo verdict files agree with the Judge', () => {
  for (const name of NAMES) {
    it(`${name}: action and diagnosis match`, async () => {
      const expected = JSON.parse(await readFile(path.join(VERDICTS, `${name}.json`), 'utf8')) as Verdict;
      const ref: PackageRef = expected.package;
      const actual = await check(ref, ctx);
      expect({ action: actual.action, diagnosis: actual.diagnosis }).toEqual({
        action: expected.action,
        diagnosis: expected.diagnosis,
      });
    });
  }
});
