import { describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@phantom/core';
import type { Action, Diagnosis, Verdict } from '@phantom/core';
import { formatHookMessage } from '../src/hookMessage.js';

const ESC = '\u001b';

function fakeVerdict(action: Action, diagnosis: Diagnosis, extra: Partial<Verdict> = {}): Verdict {
  return {
    contractVersion: CONTRACT_VERSION,
    package: { ecosystem: 'npm', name: 'ghostly-fake-lib', normalizedName: 'ghostly-fake-lib', source: 'cli' },
    action,
    diagnosis,
    headline: 'Ghost detected: this package does not exist on npm.',
    reasons: ['ghostly-fake-lib (npm) does not exist on the registry.'],
    signals: [
      {
        id: 'registry.not_found',
        organ: 'registry',
        strength: 'decisive',
        summary: 'Not found.',
        evidence: [{ label: 'invented by', value: '3/3 models', source: 'seance:2026-11-26', observedAt: '2026-11-26T00:00:00Z' }],
      },
    ],
    seams: [],
    policyVersion: 'test',
    checkedAt: '2026-11-30T00:00:00.000Z',
    demo: true,
    ...extra,
  };
}

describe('formatHookMessage', () => {
  it('prints the block message without colors and stays within 5 lines', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST', { suggestion: { name: 'jscodeshift', reason: 'close name', from: 'name' } });
    const lines = formatHookMessage(verdict, false).split('\n');
    expect(lines).toEqual([
      'PHANTOM IMPORTS · ✗ BLOCK · Ghost',
      'ghostly-fake-lib (npm) does not exist on the registry.',
      'Invented by: 3/3 models (seance:2026-11-26)',
      'Did you mean: jscodeshift ?',
      'Fix: replace ghostly-fake-lib with jscodeshift, then retry.',
    ]);
  });

  it('adds Night-palette escapes only when color is on', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST');
    expect(formatHookMessage(verdict, true)).toContain(`${ESC}[38;2;255;92;108m`);
    expect(formatHookMessage(verdict, false)).not.toContain(ESC);
  });

  it('drops the suggestion line and uses a generic fix when there is no suggestion', () => {
    const lines = formatHookMessage(fakeVerdict('BLOCK', 'GHOST'), false).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('Fix: do not install ghostly-fake-lib; ask the user for a verified package.');
  });

  it('ends REVIEW with the allowlist line', () => {
    const lines = formatHookMessage(fakeVerdict('REVIEW', 'FOG'), false).split('\n');
    expect(lines[0]).toBe('PHANTOM IMPORTS · ⚠ REVIEW · Fog');
    expect(lines.at(-1)).toBe('Ask the user before installing. To allow: add it to .phantom/allowlist.json.');
  });

  it('prints ALLOW with no fix line', () => {
    const lines = formatHookMessage(fakeVerdict('ALLOW', 'LIVING', { reasons: ['Looks healthy.'], signals: [] }), false).split('\n');
    expect(lines).toEqual(['PHANTOM IMPORTS · ✓ ALLOW · Living', 'Looks healthy.']);
  });

  describe('ALLOW with a leftover signal (issue #62)', () => {
    const lowDownloads: Verdict['signals'] = [
      {
        id: 'registry.low_downloads',
        organ: 'registry',
        strength: 'weak',
        summary: 'Few downloads.',
        evidence: [{ label: 'weekly downloads', value: '50', source: 'fixtures:registry', observedAt: '2026-11-30T00:00:00Z' }],
      },
    ];
    const allow = (extra: Partial<Verdict> = {}): Verdict =>
      fakeVerdict('ALLOW', 'LIVING', {
        headline: 'No problem found: safe to install.',
        reasons: [],
        signals: lowDownloads,
        ...extra,
      });

    it('presents the evidence as information that did not affect the verdict', () => {
      expect(formatHookMessage(allow(), false).split('\n')).toEqual([
        'PHANTOM IMPORTS · ✓ ALLOW · Living',
        'No problem found: safe to install.',
        'For information, did not affect the verdict: Weekly downloads: 50 (fixtures:registry)',
      ]);
    });

    it('keeps cleaning control characters on the information line', () => {
      const dirty = [{ ...lowDownloads[0]!, evidence: [{ ...lowDownloads[0]!.evidence[0]!, value: `5${ESC}[2J0` }] }];
      const lines = formatHookMessage(allow({ signals: dirty }), false).split('\n');
      expect(lines.join('\n')).not.toContain(ESC);
      expect(lines[2]?.startsWith('For information, did not affect the verdict: Weekly downloads: ')).toBe(true);
      expect(lines.length).toBeLessThanOrEqual(5);
    });

    it('leaves REVIEW and BLOCK evidence lines unprefixed', () => {
      for (const action of ['REVIEW', 'BLOCK'] as const) {
        const text = formatHookMessage(fakeVerdict(action, 'POSSESSED', { signals: lowDownloads }), false);
        expect(text).toContain('\nWeekly downloads: 50 (fixtures:registry)\n');
        expect(text).not.toContain('For information');
      }
    });
  });

  it('strips control characters from package text', () => {
    const verdict = fakeVerdict('BLOCK', 'GHOST', { reasons: [`bad${ESC}[2Jname`] });
    expect(formatHookMessage(verdict, false)).not.toContain(ESC);
  });
});
