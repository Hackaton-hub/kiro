import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyAllowlist, check, findAllowlistEntry, judge, parseAllowlist, readAllowlist } from '../src/index.js';
import type { AllowlistEntry } from '../src/index.js';
import type { CheckContext, Organ, PackageRef, Signal, SignalId, SignalProvider } from '../src/types.js';

const ctx: CheckContext = { now: new Date('2026-11-30T00:00:00Z'), offline: true, timeoutMs: 50 };

const ref = (name: string, ecosystem: 'npm' | 'pypi' = 'npm', normalizedName = name.toLowerCase()): PackageRef => ({
  ecosystem,
  name,
  normalizedName,
  source: 'cli',
});

const sig = (id: SignalId, organ: Organ, strength: Signal['strength'] = 'strong'): Signal => ({
  id,
  organ,
  strength,
  summary: `demo ${id}`,
  evidence: [{ label: 'demo', value: id, source: 'test', observedAt: ctx.now.toISOString() }],
});

const entry = (name: string, reason = 'reviewed by the team', ecosystem: 'npm' | 'pypi' = 'npm'): AllowlistEntry => ({
  ecosystem,
  name,
  reason,
});

describe('parseAllowlist', () => {
  it('reads valid entries', () => {
    expect(parseAllowlist('[{"ecosystem":"npm","name":"demo-snooper-lib","reason":"internal"}]')).toEqual([
      entry('demo-snooper-lib', 'internal'),
    ]);
  });

  it.each(['', 'not json', '{}', 'null', '"x"', '42'])('gives an empty list for %j', (text) => {
    expect(parseAllowlist(text)).toEqual([]);
  });

  it('drops only the invalid entries', () => {
    const text = JSON.stringify([
      { ecosystem: 'npm', name: 'a-lib', reason: 'ok' },
      { ecosystem: 'maven', name: 'b-lib', reason: 'ok' },
      { ecosystem: 'npm', name: '', reason: 'ok' },
      { ecosystem: 'npm', name: 'c-lib', reason: '   ' },
      { ecosystem: 'npm', name: 'd-lib' },
      null,
      7,
      { ecosystem: 'pypi', name: 'e-lib', reason: 'ok' },
    ]);
    expect(parseAllowlist(text).map((e) => e.name)).toEqual(['a-lib', 'e-lib']);
  });

  it('removes control characters from the reason', () => {
    const [e] = parseAllowlist(JSON.stringify([{ ecosystem: 'npm', name: 'a-lib', reason: 'ok\u001b[31m\nred' }]));
    expect(e?.reason).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe('readAllowlist', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'phantom-allowlist-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('gives an empty list for a missing file', async () => {
    expect(await readAllowlist(join(dir, 'nope.json'))).toEqual([]);
  });

  it('gives an empty list for an invalid file', async () => {
    const path = join(dir, 'bad.json');
    await writeFile(path, '{ broken');
    expect(await readAllowlist(path)).toEqual([]);
  });

  it('reads a valid file', async () => {
    const path = join(dir, 'ok.json');
    await writeFile(path, JSON.stringify([entry('demo-snooper-lib')]));
    expect(await readAllowlist(path)).toEqual([entry('demo-snooper-lib')]);
  });

  it('the default path is the repository file, resolved from the source and not the cwd', async () => {
    // .phantom/allowlist.json holds [] in the repository: the call must not fail and must return a list.
    expect(Array.isArray(await readAllowlist())).toBe(true);
  });
});

describe('findAllowlistEntry', () => {
  it('compares normalized names', () => {
    const list = [entry('Demo_Py_Lib', 'ok', 'pypi'), entry('@Scope/Demo-Lib')];
    expect(findAllowlistEntry(list, 'pypi', 'demo-py-lib')).toBeDefined();
    expect(findAllowlistEntry(list, 'npm', '@scope/demo-lib')).toBeDefined();
  });

  it('does not match across ecosystems', () => {
    expect(findAllowlistEntry([entry('demo-lib', 'ok', 'npm')], 'pypi', 'demo-lib')).toBeUndefined();
  });
});

describe('applyAllowlist', () => {
  const reviewSignals = [sig('name.lookalike', 'name')];
  const blockSignals = [sig('eye.secret_access', 'eye', 'decisive')];

  it('turns a REVIEW into ALLOW with the allowlisted reason', () => {
    const verdict = judge(ref('demo-lookalike-lib'), reviewSignals, ctx);
    expect(verdict.action).toBe('REVIEW');
    const out = applyAllowlist(verdict, [entry('demo-lookalike-lib', 'we use it on purpose')]);
    expect(out.action).toBe('ALLOW');
    expect(out.diagnosis).toBe('LIVING');
    expect(out.reasons).toEqual(['allowlisted: we use it on purpose']);
    expect(out.suggestion).toBeUndefined();
    expect(out.headline.length).toBeLessThanOrEqual(80);
    expect(out.signals).toEqual(verdict.signals);
  });

  it('turns a BLOCK that is not a ghost or malware into ALLOW', () => {
    const verdict = judge(ref('demo-snooper-lib'), blockSignals, ctx);
    expect(verdict.action).toBe('BLOCK');
    expect(applyAllowlist(verdict, [entry('demo-snooper-lib')]).action).toBe('ALLOW');
  });

  it('matches on the normalized name, whatever the spelling', () => {
    const verdict = judge(ref('Demo_Snooper_Lib', 'pypi', 'demo-snooper-lib'), blockSignals, ctx);
    expect(applyAllowlist(verdict, [entry('demo.snooper.lib', 'ok', 'pypi')]).action).toBe('ALLOW');
  });

  it.each(['registry.not_found', 'osv.malware', 'net.unreachable'] as const)('never overrides %s', (id) => {
    const verdict = judge(ref('demo-ghost-lib'), [sig(id, id.startsWith('osv') ? 'osv' : 'registry', 'decisive')], ctx);
    expect(verdict.action).not.toBe('ALLOW');
    expect(applyAllowlist(verdict, [entry('demo-ghost-lib')])).toBe(verdict);
  });

  it('keeps a verdict unchanged when the package is not listed', () => {
    const verdict = judge(ref('demo-snooper-lib'), blockSignals, ctx);
    expect(applyAllowlist(verdict, [entry('other-lib')])).toBe(verdict);
  });

  it('keeps an ALLOW unchanged', () => {
    const verdict = judge(ref('demo-healthy-lib'), [], ctx);
    expect(applyAllowlist(verdict, [entry('demo-healthy-lib')])).toBe(verdict);
  });

  it('cuts a long reason in the headline to 80 characters', () => {
    const verdict = judge(ref('demo-snooper-lib'), blockSignals, ctx);
    const out = applyAllowlist(verdict, [entry('demo-snooper-lib', 'x'.repeat(500))]);
    expect(out.headline.length).toBeLessThanOrEqual(80);
  });
});

describe('check() with the allowlist', () => {
  const provider = (organ: Organ, id: SignalId, strength: Signal['strength'] = 'strong'): SignalProvider => ({
    organ,
    collect: async () => [sig(id, organ, strength)],
  });

  it('applies the injected allowlist after the Judge', async () => {
    const list = [entry('demo-snooper-lib')];
    const providers = [provider('eye', 'eye.secret_access', 'decisive')];
    const blocked = await check(ref('demo-snooper-lib'), ctx, { providers, allowlist: [] });
    const allowed = await check(ref('demo-snooper-lib'), ctx, { providers, allowlist: list });
    expect(blocked.action).toBe('BLOCK');
    expect(allowed.action).toBe('ALLOW');
    expect(allowed.reasons).toEqual(['allowlisted: reviewed by the team']);
  });

  it('does not let the allowlist hide a ghost', async () => {
    const verdict = await check(ref('demo-ghost-lib'), ctx, {
      providers: [provider('registry', 'registry.not_found', 'decisive')],
      allowlist: [entry('demo-ghost-lib')],
    });
    expect(verdict.action).toBe('BLOCK');
    expect(verdict.diagnosis).toBe('GHOST');
  });
});
