import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../demo/fixtures');
const REGISTRY = path.join(FIXTURES, 'registry');
const OSV = path.join(FIXTURES, 'osv');
const DEMO_DATE = new Date('2026-11-30T10:00:00.000Z');
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const ADDED_REGISTRY = [
  'npm__demo-healthy-lib.json',
  'npm__demo-malware-lib.json',
  'npm__demo-vulnerable-lib.json',
  'pypi__demo-healthy-py.json',
  'pypi__demo-ghost-py.json',
];
const ADDED_OSV = ['npm__demo-malware-lib.json', 'npm__demo-vulnerable-lib.json'];

const read = (dir: string, file: string): string => readFileSync(path.join(dir, file), 'utf8');
const readJson = (dir: string, file: string): any => JSON.parse(read(dir, file));
const jsonFiles = (dir: string): string[] => readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('s2 demo fixtures (smoke)', () => {
  it('has the required registry and OSV fixture files (8.1, 8.2, 8.3)', () => {
    for (const f of [
      'npm__demo-healthy-lib.json',
      'npm__demo-malware-lib.json',
      'npm__demo-vulnerable-lib.json',
      'pypi__demo-healthy-py.json',
      'pypi__demo-ghost-py.json',
    ]) {
      expect(existsSync(path.join(REGISTRY, f)), f).toBe(true);
    }
    for (const f of ['npm__demo-malware-lib.json', 'npm__demo-vulnerable-lib.json']) {
      expect(existsSync(path.join(OSV, f)), f).toBe(true);
    }
  });

  it('keeps healthy.json and npm__demo-healthy-lib.json identical (8.1, 8.4)', () => {
    expect(read(REGISTRY, 'npm__demo-healthy-lib.json')).toBe(read(REGISTRY, 'healthy.json'));
  });

  it('has a healthy PyPI fixture (200) and a ghost PyPI fixture (404) (8.2)', () => {
    expect(readJson(REGISTRY, 'pypi__demo-healthy-py.json').status).toBe(200);
    expect(readJson(REGISTRY, 'pypi__demo-ghost-py.json').status).toBe(404);
  });

  it('has one MAL- advisory fixture and one non-MAL- advisory fixture (8.3)', () => {
    const ids = (f: string): string[] => readJson(OSV, f).body.vulns.map((v: { id: string }) => v.id);
    const malIds = ids('npm__demo-malware-lib.json');
    const otherIds = ids('npm__demo-vulnerable-lib.json');
    expect(malIds.length).toBeGreaterThan(0);
    expect(malIds.every((id) => id.startsWith('MAL-'))).toBe(true);
    expect(otherIds.length).toBeGreaterThan(0);
    expect(otherIds.some((id) => !id.startsWith('MAL-'))).toBe(true);
  });

  it.each(['npm__demo-malware-lib.json', 'npm__demo-vulnerable-lib.json'])(
    '%s is older than 30 days and has over 100 weekly downloads (8.5)',
    (file) => {
      const fixture = readJson(REGISTRY, file);
      expect(fixture.status).toBe(200);
      expect(fixture.weeklyDownloads).toBeGreaterThan(100);
      const created = Date.parse(fixture.body.time.created);
      expect(Number.isNaN(created)).toBe(false);
      expect(DEMO_DATE.getTime() - created).toBeGreaterThan(THIRTY_DAYS_MS);
    },
  );

  it('every registry and OSV fixture is valid JSON (8.4)', () => {
    for (const dir of [REGISTRY, OSV]) {
      for (const f of jsonFiles(dir)) {
        expect(() => JSON.parse(read(dir, f)), f).not.toThrow();
      }
    }
  });

  it('contains no executable code or executable file extensions (8.6)', () => {
    const forbiddenExt = /\.(js|cjs|mjs|ts|sh|bash|ps1|bat|cmd|exe|dll|py|html?)$/i;
    const forbiddenContent = [
      /<script/i,
      /\beval\s*\(/,
      /\brequire\s*\(/,
      /\bchild_process\b/,
      /\b(curl|wget)\s+\S/i,
      /\b(?:ba)?sh\s+-c\b/,
      /\bpowershell\b/i,
      /\brm\s+-rf\b/,
    ];
    for (const dir of [REGISTRY, OSV]) {
      for (const f of readdirSync(dir)) {
        expect(forbiddenExt.test(f), `${f} has an executable extension`).toBe(false);
      }
    }
    // Content scan covers the fixtures added by this spec. The older
    // npm__demo-possessed-lib.json is a harmless marker-file demo that must stay unchanged (8.4).
    const added: [string, string][] = [
      ...ADDED_REGISTRY.map((f): [string, string] => [REGISTRY, f]),
      ...ADDED_OSV.map((f): [string, string] => [OSV, f]),
    ];
    for (const [dir, f] of added) {
      const text = read(dir, f);
      for (const pattern of forbiddenContent) {
        expect(pattern.test(text), `${f} matches ${pattern}`).toBe(false);
      }
    }
  });
});
