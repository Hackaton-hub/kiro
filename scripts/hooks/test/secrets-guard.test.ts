import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findSecret, runSecretsGuard } from '../secrets-guard.js';

// Fake keys are assembled at runtime so this file never holds a key-shaped literal
// (the secrets-guard hook would block writing it, and scanners would flag it).
const FAKE = {
  groq: `gsk${'_'}FAKEFAKEFAKEFAKEFAKEFAKEFAKE`,
  openai: `sk${'-'}FAKEFAKEFAKEFAKEFAKEFAKEFAKE`,
  ghp: `ghp${'_'}FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE`,
  ghPat: `github${'_pat_'}FAKEFAKEFAKEFAKEFAKEFAKE`,
  aws: `AKIA${'FAKEFAKEFAKEFAKE'}`,
  pem: `-----BEGIN ${'RSA PRIVATE KEY'}-----\nFAKE\n-----END ${'RSA PRIVATE KEY'}-----`,
};

const write = (path: string, content: string): string => JSON.stringify({ tool_input: { path, content } });

describe('secrets-guard', () => {
  it.each(Object.entries(FAKE))('blocks %s in a normal file with exit 2', (_name, key) => {
    const res = runSecretsGuard(write('packages/core/src/a.ts', `const k = "${key}";`));
    expect(res.exitCode).toBe(2);
    expect(res.stderr).not.toContain('FAKEFAKE');
    expect(res.stderr.split('\n').length).toBeLessThanOrEqual(2);
  });

  it('allows the git-ignored .env file, also with an absolute Windows path', () => {
    expect(runSecretsGuard(write('.env', `GROQ_API_KEY=${FAKE.groq}`)).exitCode).toBe(0);
    expect(runSecretsGuard(write('C:\\repo\\.env', `GROQ_API_KEY=${FAKE.groq}`)).exitCode).toBe(0);
  });

  it('allows .env.example with empty values but blocks one holding a key', () => {
    expect(runSecretsGuard(write('.env.example', 'GROQ_API_KEY=\nOPENAI_API_KEY=\n')).exitCode).toBe(0);
    expect(runSecretsGuard(write('.env.example', `GROQ_API_KEY=${FAKE.groq}`)).exitCode).toBe(2);
  });

  it('blocks other .env.* files, which are not the exempt .env', () => {
    expect(runSecretsGuard(write('.env.local', FAKE.openai)).exitCode).toBe(2);
  });

  it('checks replacement text sent as newStr', () => {
    const input = JSON.stringify({ tool_input: { path: 'a.ts', newStr: FAKE.aws } });
    expect(runSecretsGuard(input).exitCode).toBe(2);
  });

  it('does not match short prefixes used in prose', () => {
    expect(findSecret('Keys start with gsk_ or sk- or ghp_ or AKIA.')).toBeUndefined();
  });

  it('passes on invalid JSON, empty input and missing content without throwing', () => {
    for (const input of ['', 'not json', 'null', '[]', '{}', '{"tool_input":null}', '{"tool_input":{"path":"a.ts"}}']) {
      expect(runSecretsGuard(input).exitCode).toBe(0);
    }
  });

  describe('properties', () => {
    const safeChar = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789 \n.,;(){}=');
    const safeText = fc.array(safeChar, { maxLength: 80 }).map((c) => c.join(''));
    const alnum = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'];
    const body = (len: number, chars = alnum) =>
      fc.array(fc.constantFrom(...chars), { minLength: len, maxLength: len + 20 }).map((c) => c.join(''));
    const upperDigits = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];

    const fakeKey = fc.oneof(
      body(30).map((b) => `gsk${'_'}${b}`),
      body(30).map((b) => `sk${'-'}${b}`),
      body(36).map((b) => `ghp${'_'}${b}`),
      body(30).map((b) => `github${'_pat_'}${b}`),
      fc.array(fc.constantFrom(...upperDigits), { minLength: 16, maxLength: 16 }).map((c) => `AKIA${c.join('')}`),
      fc.constant(FAKE.pem),
    );

    it('a text containing a fake key is always blocked', () => {
      fc.assert(
        fc.property(safeText, fakeKey, safeText, (before, key, after) => {
          const res = runSecretsGuard(write('src/x.ts', `${before} ${key} ${after}`));
          expect(res.exitCode).toBe(2);
        }),
        { numRuns: 200 },
      );
    });

    it('a text without any key pattern is never blocked', () => {
      fc.assert(
        fc.property(safeText, (text) => {
          expect(runSecretsGuard(write('src/x.ts', text)).exitCode).toBe(0);
        }),
        { numRuns: 200 },
      );
    });

    it('never throws on arbitrary stdin', () => {
      fc.assert(fc.property(fc.string(), (s) => [0, 2].includes(runSecretsGuard(s).exitCode)), { numRuns: 200 });
    });
  });
});
