import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EVIDENCE_ITEMS, scanFiles } from '../src/providers/eye.js';
import type { FileEntry } from '../src/providers/eye.js';
import type { SignalId } from '../src/types.js';

const NUM_RUNS = 100;
const NOW = new Date('2026-11-28T10:00:00.000Z');
const EYE_IDS: SignalId[] = [
  'eye.install_script',
  'eye.network',
  'eye.secret_access',
  'eye.obfuscation',
  'eye.unexpected_binary',
];
const INSTALL_KEYS = ['preinstall', 'install', 'postinstall'] as const;

// Shared arbitrary: a package file tree with a mix of manifests, JS, binaries and noise.
const pathArb = fc.oneof(
  fc.constantFrom('package.json', 'index.js', 'lib/util.cjs', 'bin/run.mjs', 'README.md', 'addon.node', 'tool.exe'),
  fc
    .tuple(
      fc.stringMatching(/^[a-z]{1,8}$/),
      fc.constantFrom('.js', '.cjs', '.mjs', '.json', '.txt', '.so', ''),
    )
    .map(([name, ext]) => `${name}${ext}`),
);

const jsSnippetArb = fc.constantFrom(
  "fetch('http://a.invalid/');",
  "const https = require('node:https');",
  'const e = process.env;',
  "eval(Buffer.from('aGk=', 'base64').toString());",
  "// fetch('http://a.invalid/')",
  'const x = 1;',
);

const packageJsonTextArb = fc.oneof(
  fc.string(),
  fc.constantFrom(
    '{}',
    '{"scripts":{"postinstall":"node a.js"}}',
    '{"scripts":{"build":"tsc"}}',
    '{"scripts":null}',
    '[]',
  ),
);

export const fileEntriesArb: fc.Arbitrary<FileEntry[]> = fc.array(
  fc.record(
    {
      path: pathArb,
      text: fc.oneof(fc.string(), jsSnippetArb, packageJsonTextArb),
      magicNumber: fc.constantFrom('ELF' as const, 'PE' as const, 'MACHO' as const),
    },
    { requiredKeys: ['path', 'text'] },
  ),
  { maxLength: 12 },
);

describe('eye property tests (Milestone 1)', () => {
  it('Property 1: Every signal has well-formed evidence and organ', () => {
    // Feature: s7-eye, Property 1: Every signal has well-formed evidence and organ
    // **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 6.5**
    fc.assert(
      fc.property(fileEntriesArb, (files) => {
        const signals = scanFiles(files, NOW);
        for (const signal of signals) {
          expect(signal.organ).toBe('eye');
          expect(EYE_IDS).toContain(signal.id);
          expect(signal.evidence.length).toBeGreaterThanOrEqual(1);
          for (const item of signal.evidence) {
            expect(item.observedAt).toBe(NOW.toISOString());
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 2: No install script, no install-script signal', () => {
    // Feature: s7-eye, Property 2: No install script, no install-script signal
    // **Validates: Requirements 3.4**
    const otherKeyArb = fc
      .stringMatching(/^[a-z]{1,10}$/)
      .filter((key) => !(INSTALL_KEYS as readonly string[]).includes(key));
    const manifestArb = fc.record(
      {
        name: fc.stringMatching(/^[a-z]{1,10}$/),
        scripts: fc.dictionary(otherKeyArb, fc.string()),
        dependencies: fc.dictionary(fc.stringMatching(/^[a-z]{1,10}$/), fc.constant('1.0.0')),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(manifestArb, fileEntriesArb, (manifest, others) => {
        const files: FileEntry[] = [
          ...others.filter((f) => f.path !== 'package.json'),
          { path: 'package.json', text: JSON.stringify(manifest) },
        ];
        const ids = scanFiles(files, NOW).map((s) => s.id);
        expect(ids).not.toContain('eye.install_script');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 3: An install script is always flagged, with the right evidence', () => {
    // Feature: s7-eye, Property 3: An install script is always flagged, with the right evidence
    // **Validates: Requirements 3.1, 3.2, 3.3**
    const commandArb = fc.stringMatching(/^[a-z][a-z0-9 ./-]{0,40}$/);
    const scriptsArb = fc
      .subarray([...INSTALL_KEYS], { minLength: 1 })
      .chain((keys) =>
        fc.tuple(...keys.map((key) => commandArb.map((command) => [key, command] as const))),
      );
    fc.assert(
      fc.property(scriptsArb, (entries) => {
        const scripts = Object.fromEntries(entries);
        const files: FileEntry[] = [
          { path: 'package.json', text: JSON.stringify({ name: 'p', scripts }, null, 2) },
        ];
        const found = scanFiles(files, NOW).filter((s) => s.id === 'eye.install_script');
        expect(found).toHaveLength(1);
        const evidence = found[0]!.evidence;
        const scriptValues = evidence.filter((e) => e.label === 'script').map((e) => e.value);
        for (const [, command] of entries) expect(scriptValues).toContain(command);
        const locations = evidence.filter((e) => e.label === 'location').map((e) => e.value);
        // One location per declared hook, each on package.json.
        expect(locations).toHaveLength(entries.length);
        for (const location of locations) expect(location).toMatch(/^package\.json:\d+$/);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 4: Invalid package.json never crashes and never flags an install script', () => {
    // Feature: s7-eye, Property 4: Invalid package.json never crashes and never flags an install script
    // **Validates: Requirements 3.5, 6.1, 6.2**
    const invalidJsonArb = fc.string().filter((text) => {
      try {
        JSON.parse(text);
        return false;
      } catch {
        return true;
      }
    });
    fc.assert(
      fc.property(invalidJsonArb, (text) => {
        const files: FileEntry[] = [
          { path: 'package.json', text },
          { path: 'index.js', text: "fetch('http://a.invalid/');" },
        ];
        const ids = scanFiles(files, NOW).map((s) => s.id);
        expect(ids).not.toContain('eye.install_script');
        // Other files are still analysed.
        expect(ids).toContain('eye.network');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 5: Network access inside a string literal is detected only when passed to a call, never from a comment', () => {
    // Feature: s7-eye, Property 5: Network access inside a string literal is detected only when passed to a call, never from a comment
    // **Validates: Requirements 4.1, 4.3, 4.7, 4.8**
    const urlArb = fc
      .tuple(fc.constantFrom('http', 'https'), fc.stringMatching(/^[a-z]{1,10}$/))
      .map(([scheme, host]) => `${scheme}://${host}.invalid/`);
    interface Snippet {
      code: string;
      network: boolean;
    }
    const snippetArb: fc.Arbitrary<Snippet> = fc
      .tuple(urlArb, fc.nat({ max: 9 }))
      .map(([url, kind]): Snippet => {
        switch (kind) {
          case 0: return { code: `fetch('${url}');`, network: true };
          case 1: return { code: `http.get('${url}');`, network: true };
          case 2: return { code: `https.request('${url}', cb);`, network: true };
          case 3: return { code: `request('${url}');`, network: true };
          case 4: return { code: `const u = new URL('${url}');`, network: true };
          case 5: return { code: `const u = '${url}';`, network: false };
          case 6: return { code: `console.log('${url}');`, network: false };
          case 7: return { code: `// see ${url}`, network: false };
          case 8: return { code: `/* see ${url} */`, network: false };
          default: return { code: `const n = 1; // ${url}`, network: false };
        }
      });
    fc.assert(
      fc.property(fc.array(snippetArb, { minLength: 1, maxLength: 8 }), (snippets) => {
        const text = snippets.map((s) => s.code).join('\n');
        const ids = scanFiles([{ path: 'index.js', text }], NOW).map((s) => s.id);
        const expected = snippets.some((s) => s.network);
        expect(ids.includes('eye.network')).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 6: Network evidence is capped at 10 items', () => {
    // Feature: s7-eye, Property 6: Network evidence is capped at 10 items
    // **Validates: Requirements 4.2**
    const fileArb = fc.integer({ min: 1, max: 15 });
    fc.assert(
      fc.property(fc.array(fileArb, { minLength: 1, maxLength: 5 }), (lineCounts) => {
        const files: FileEntry[] = lineCounts.map((count, index) => ({
          path: `src/file${index}.js`,
          text: Array.from({ length: count }, (_, n) => `fetch('http://a.invalid/${n}');`).join('\n'),
        }));
        const found = scanFiles(files, NOW).filter((s) => s.id === 'eye.network');
        expect(found).toHaveLength(1);
        // Every fetch line is a match, so the count is exactly the total, capped at the limit.
        const total = lineCounts.reduce((sum, count) => sum + count, 0);
        expect(found[0]!.evidence).toHaveLength(Math.min(total, MAX_EVIDENCE_ITEMS));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
