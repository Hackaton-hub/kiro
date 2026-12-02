import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CONTRACT_VERSION } from '@phantom/core';
import type { Action, CheckContext, Diagnosis, PackageRef, Verdict } from '@phantom/core';
import { runGate } from '../src/gate.js';

// ---- Shared generators and helpers (reused by properties G2 to G5) ----

export const actionArb: fc.Arbitrary<Action> = fc.constantFrom<Action>('ALLOW', 'REVIEW', 'BLOCK');
export const diagnosisArb: fc.Arbitrary<Diagnosis> = fc.constantFrom<Diagnosis>(
  'LIVING',
  'GHOST',
  'POSSESSED',
  'CURSED',
  'FOG',
);

// Small alphabet so install commands parse deterministically.
export const nameArb = fc.stringMatching(/^[a-z][a-z0-9-]{1,12}$/);

export const installCommandArb = fc
  .array(nameArb, { minLength: 1, maxLength: 4 })
  .map((names) => `npm install ${names.join(' ')}`);

// Commands that must parse to zero PackageRef.
export const nonInstallCommandArb = fc.constantFrom('ls -la', 'echo hi', 'cd /tmp', '', '   ', 'git status');

// Stub verdict: no network, no randomness.
export function fakeVerdict(name: string, action: Action, diagnosis: Diagnosis): Verdict {
  return {
    contractVersion: CONTRACT_VERSION,
    package: { ecosystem: 'npm', name, normalizedName: name, source: 'hook' },
    action,
    diagnosis,
    headline: 'Stub verdict for tests.',
    reasons: [`${name} (npm) is a stub verdict.`],
    signals: [
      {
        id: 'registry.not_found',
        organ: 'registry',
        strength: 'decisive',
        summary: 'Stub signal.',
        evidence: [{ label: 'stub', value: 'stub', source: 'test', observedAt: '2026-11-30T00:00:00Z' }],
      },
    ],
    seams: [],
    policyVersion: 'test',
    checkedAt: '2026-11-30T00:00:00.000Z',
    demo: true,
  };
}

// Never settles. Pair with a small injected deadlineMs.
export const hangingCheck = (_ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => new Promise<Verdict>(() => {});

// Fake Check_Engine keyed by normalized name, with an optional set of names that throw.
export function makeFakeCheck(outcomes: Map<string, Action>, failing: Set<string>) {
  return async (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => {
    if (failing.has(ref.normalizedName)) throw new Error('boom');
    return fakeVerdict(ref.name, outcomes.get(ref.normalizedName) ?? 'ALLOW', 'LIVING');
  };
}

function isValidJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function hasStringCommand(value: unknown): boolean {
  const command = (value as { tool_input?: { command?: unknown } } | null)?.tool_input?.command;
  return typeof command === 'string';
}

describe('runGate properties', () => {
  it('G1: a non-install command, or input with no usable command, allows through without calling check', async () => {
    // **Validates: Requirements 1.4, 5.2, 8.1**
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          nonInstallCommandArb.map((command) => JSON.stringify({ tool_input: { command } })),
          // Valid JSON with no string at tool_input.command.
          fc
            .jsonValue()
            .filter((value) => !hasStringCommand(value))
            .map((value) => JSON.stringify(value)),
          fc.string({ maxLength: 20 }),
        ),
        async (stdinText) => {
          let called = false;
          const deps = {
            check: async () => {
              called = true;
              return fakeVerdict('x', 'ALLOW', 'LIVING');
            },
            demo: true,
          };
          const result = await runGate(stdinText, deps);
          // Invalid JSON is covered by G4; G1 only covers valid JSON.
          if (isValidJson(stdinText) && !hasStringCommand(JSON.parse(stdinText))) {
            expect(result).toEqual({ exitCode: 0, stderr: '' });
            expect(called).toBe(false);
          } else if (isValidJson(stdinText)) {
            // Valid JSON with a string command that is not an install command.
            expect(result).toEqual({ exitCode: 0, stderr: '' });
            expect(called).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('G2: any blocking verdict stops the command and names every blocking package in order', async () => {
    // **Validates: Requirements 2.2, 2.3, 3.1, 3.2, 3.3, 3.5, 3.7, 8.2**
    await fc.assert(
      fc.asyncProperty(
        fc
          .array(actionArb, { minLength: 1, maxLength: 6 })
          .filter((actions) => actions.some((action) => action !== 'ALLOW')),
        async (actions) => {
          // Index-based names are unique and none is a substring of another ("p1x" vs "p11x").
          const names = actions.map((_, index) => `p${index}x`);
          const outcomes = new Map<string, Action>(names.map((name, index) => [name, actions[index]!]));
          const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
          const result = await runGate(stdinText, { check: makeFakeCheck(outcomes, new Set()), demo: true });

          expect(result.exitCode).toBe(2);
          let cursor = -1;
          names.forEach((name, index) => {
            if (actions[index] === 'ALLOW') {
              expect(result.stderr).not.toContain(name);
            } else {
              const position = result.stderr.indexOf(name, cursor + 1);
              expect(position).toBeGreaterThan(cursor);
              cursor = position;
            }
          });
        },
      ),
      { numRuns: 200 },
    );
  });

  it('G4: invalid JSON, or an install command whose check throws, rejects or hangs, gives exitCode 2', async () => {
    // **Validates: Requirements 5.1, 5.3, 5.4, 5.7, 8.4**
    const rejectingCheck = (_ref: PackageRef, _ctx: CheckContext): Promise<Verdict> =>
      Promise.reject(new Error('rejected'));
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.string({ maxLength: 30 }).filter((text) => !isValidJson(text)),
          fc
            .tuple(
              fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }),
              fc.constantFrom('throw' as const, 'reject' as const, 'hang' as const),
              fc.integer({ min: 10, max: 50 }),
            )
            .map(([names, mode, deadlineMs]) => ({ names, mode, deadlineMs })),
        ),
        async (input) => {
          if (typeof input === 'string') {
            const result = await runGate(input, {
              check: async () => fakeVerdict('x', 'ALLOW', 'LIVING'),
              demo: true,
            });
            expect(result.exitCode).toBe(2);
            expect(result.stderr.startsWith('Phantom could not check this install')).toBe(true);
          } else {
            const { names, mode, deadlineMs } = input;
            const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
            const check =
              mode === 'hang'
                ? hangingCheck
                : mode === 'reject'
                  ? rejectingCheck
                  : makeFakeCheck(new Map(), new Set(names));
            const result = await runGate(stdinText, { check, demo: true, deadlineMs });
            expect(result.exitCode).toBe(2);
            expect(result.stderr).toContain('Phantom could not check this install');
            for (const name of names) expect(result.stderr).toContain(name);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('G5: runGate is total, never throws, never emits ESC and never leaks the raw command', async () => {
    // **Validates: Requirements 2.4, 3.6, 5.5, 5.6, 5.7, 7.1, 8.5**
    // Uppercase plus underscore cannot collide with generated package names (lowercase only).
    const markerArb = fc.stringMatching(/^[0-9a-f]{8,12}$/).map((hex) => `MARKER_${hex}`);
    type Behavior = 'ok-allow' | 'ok-block' | 'ok-review' | 'throw' | 'reject' | 'hang';
    const behaviorArb = fc.constantFrom<Behavior>('ok-allow', 'ok-block', 'ok-review', 'throw', 'reject', 'hang');
    const makeCheck = (behavior: Behavior) => {
      return (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> => {
        switch (behavior) {
          case 'ok-allow':
            return Promise.resolve(fakeVerdict(ref.name, 'ALLOW', 'LIVING'));
          case 'ok-block':
            return Promise.resolve(fakeVerdict(ref.name, 'BLOCK', 'GHOST'));
          case 'ok-review':
            return Promise.resolve(fakeVerdict(ref.name, 'REVIEW', 'FOG'));
          case 'throw':
            throw new Error('sync boom');
          case 'reject':
            return Promise.reject(new Error('rejected'));
          case 'hang':
            return hangingCheck(ref, _ctx);
        }
      };
    };
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.record({
            kind: fc.constant('install' as const),
            names: fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }),
            marker: markerArb,
          }),
          fc.record({ kind: fc.constant('raw' as const), text: fc.string({ maxLength: 40 }) }),
        ),
        behaviorArb,
        fc.integer({ min: 10, max: 50 }),
        fc.boolean(),
        async (input, behavior, deadlineMs, demo) => {
          const stdinText =
            input.kind === 'install'
              ? JSON.stringify({
                  tool_input: { command: `npm install ${input.names.join(' ')} --phantom-note=${input.marker}` },
                })
              : input.text;
          const result = await runGate(stdinText, { check: makeCheck(behavior), demo, deadlineMs });
          expect([0, 2]).toContain(result.exitCode);
          expect(typeof result.stderr).toBe('string');
          expect(result.stderr).not.toContain('\u001b');
          if (input.kind === 'install') {
            expect(result.stderr).not.toContain(input.marker);
            expect(result.stderr).not.toContain('npm install');
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('G3: when every verdict is ALLOW, runGate returns exitCode 0 and empty stderr', async () => {
    // **Validates: Requirements 2.1, 8.3**
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }),
        diagnosisArb,
        async (names, diagnosis) => {
          const stdinText = JSON.stringify({ tool_input: { command: `npm install ${names.join(' ')}` } });
          const check = async (ref: PackageRef, _ctx: CheckContext): Promise<Verdict> =>
            fakeVerdict(ref.name, 'ALLOW', diagnosis);
          const result = await runGate(stdinText, { check, demo: true });
          expect(result).toEqual({ exitCode: 0, stderr: '' });
        },
      ),
      { numRuns: 200 },
    );
  });
});
