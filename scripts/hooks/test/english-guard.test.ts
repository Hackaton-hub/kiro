import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findFrenchLine, looksFrench, runEnglishGuard } from '../english-guard.js';

// French sample lines are built from word lists so this file stays free of French prose.
const FRENCH_LINE = ['Le', 'test', 'est', 'pour', 'la', 'maison'].join(' ');
const ENGLISH_LINE = 'This function returns the parsed package reference.';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'english-guard-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function put(rel: string, text: string): string {
  const abs = join(dir, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, text);
  return JSON.stringify({ tool_input: { path: rel } });
}

describe('english-guard', () => {
  it('detects French with at least two different frequent words', () => {
    expect(looksFrench(FRENCH_LINE)).toBe(true);
    expect(looksFrench(ENGLISH_LINE)).toBe(false);
    expect(looksFrench('the la carte menu')).toBe(false);
  });

  it('warns (exit 1, never 2) on a French comment in a code file', () => {
    const res = runEnglishGuard(put('packages/core/src/a.ts', `const a = 1; // ${FRENCH_LINE}\n`), dir);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('ENGLISH GUARD');
  });

  it('warns on a French block comment', () => {
    const res = runEnglishGuard(put('a.ts', `/**\n * ${FRENCH_LINE}\n */\nexport const a = 1;\n`), dir);
    expect(res.exitCode).toBe(1);
  });

  it('ignores French inside string literals of code (only comments count)', () => {
    expect(runEnglishGuard(put('a.ts', `const s = "${FRENCH_LINE}";\n`), dir).exitCode).toBe(0);
  });

  it('does not treat URLs as comments', () => {
    expect(runEnglishGuard(put('a.ts', `const u = "https://x.dev/${FRENCH_LINE}";\n`), dir).exitCode).toBe(0);
  });

  it('warns on French prose in a markdown file but not inside a code fence', () => {
    expect(runEnglishGuard(put('docs/a.md', `# Title\n\n${FRENCH_LINE}\n`), dir).exitCode).toBe(1);
    expect(runEnglishGuard(put('docs/b.md', `# Title\n\n\`\`\`\n${FRENCH_LINE}\n\`\`\`\n`), dir).exitCode).toBe(0);
  });

  it('exempts the language steering file', () => {
    expect(runEnglishGuard(put('.kiro/steering/langue.md', `${FRENCH_LINE}\n`), dir).exitCode).toBe(0);
  });

  it('passes on English text, unknown extensions, missing files and bad input', () => {
    expect(runEnglishGuard(put('a.ts', `// ${ENGLISH_LINE}\n`), dir).exitCode).toBe(0);
    expect(runEnglishGuard(put('data.json', FRENCH_LINE), dir).exitCode).toBe(0);
    expect(runEnglishGuard(JSON.stringify({ tool_input: { path: 'missing.ts' } }), dir).exitCode).toBe(0);
    for (const input of ['', 'nope', '{}', 'null']) expect(runEnglishGuard(input, dir).exitCode).toBe(0);
  });

  it('finds the offending line', () => {
    expect(findFrenchLine(`// ok\n// ${FRENCH_LINE}\n`, false)).toBe(FRENCH_LINE);
  });
});
