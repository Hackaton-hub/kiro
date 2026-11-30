import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EVIDENCE_ITEMS, MAX_OBFUSCATED_LINE_LENGTH, scanFiles } from '../src/providers/eye.js';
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

describe('eye property tests (Milestone 2)', () => {
  it('Property 7: Single process.env property reads never trigger secret access', () => {
    // Feature: s7-eye, Property 7: Single process.env property reads never trigger secret access
    // **Validates: Requirements 7.4**
    const identifierArb = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,15}$/);
    const readArb = fc
      .tuple(identifierArb, fc.nat({ max: 3 }))
      .map(([id, kind]) => {
        switch (kind) {
          case 0: return `const v = process.env.${id};`;
          case 1: return `if (process.env.${id}) { run(); }`;
          case 2: return `console.log(process.env.${id} || 'x');`;
          default: return `const { a } = { a: process.env.${id} };`;
        }
      });
    fc.assert(
      fc.property(fc.array(readArb, { minLength: 1, maxLength: 10 }), (lines) => {
        const ids = scanFiles([{ path: 'index.js', text: lines.join('\n') }], NOW).map((s) => s.id);
        expect(ids).not.toContain('eye.secret_access');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 8: An enumerated or serialized process.env is always flagged, common uses never are, and no secret content leaks', () => {
    // Feature: s7-eye, Property 8: An enumerated or serialized process.env is always flagged, common uses never are, and no secret content leaks
    // **Validates: Requirements 7.3, 7.7**
    const identifierArb = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,15}$/);
    const markerArb = fc.stringMatching(/^[a-z0-9]{12,24}$/).map((s) => `SECRETMARK_${s}`);
    const dumpArb = fc
      .tuple(identifierArb, fc.nat({ max: 6 }), markerArb)
      .map(([id, kind, marker]) => {
        const tail = ` const note = '${marker}';`;
        const code = (() => {
          switch (kind) {
            case 0: return 'const d = JSON.stringify(process.env);';
            case 1: return 'const d = Object.keys(process.env);';
            case 2: return 'const d = Object.values(process.env);';
            case 3: return 'const d = Object.entries(process.env);';
            case 4: return 'const d = Object.getOwnPropertyNames(process.env);';
            case 5: return `for (const ${id} in process.env) { use(${id}); }`;
            default: return `for (${id} in process.env) { use(${id}); }`;
          }
        })();
        return { line: `${code}${tail}`, marker };
      });
    const commonArb = fc.tuple(identifierArb, fc.nat({ max: 3 })).map(([id, kind]) => {
      switch (kind) {
        case 0: return `const v = process.env.${id};`;
        case 1: return `const { ${id} } = process.env;`;
        case 2: return "spawn('ls', [], { env: { ...process.env } });";
        default: return `const { HOME, ${id} } = process.env;`;
      }
    });
    const fillerArb = fc.constantFrom('const x = 1;', '', '// note');

    fc.assert(
      fc.property(
        fc.array(dumpArb, { minLength: 1, maxLength: 6 }),
        fc.array(commonArb, { maxLength: 6 }),
        fc.array(fillerArb, { maxLength: 4 }),
        (dumps, commons, fillers) => {
          const text = [...fillers, ...dumps.map((d) => d.line), ...commons].join('\n');
          const found = scanFiles([{ path: 'index.js', text }], NOW).filter(
            (s) => s.id === 'eye.secret_access',
          );
          expect(found).toHaveLength(1);
          const signal = found[0]!;
          for (const item of signal.evidence) {
            expect(item.value).toMatch(/^index\.js:\d+$/);
          }
          const serialized = JSON.stringify(signal);
          for (const { marker } of dumps) expect(serialized).not.toContain(marker);
          expect(serialized).not.toContain('process.env');
        },
      ),
      { numRuns: NUM_RUNS },
    );

    fc.assert(
      fc.property(fc.array(commonArb, { minLength: 1, maxLength: 10 }), (lines) => {
        const ids = scanFiles([{ path: 'index.js', text: lines.join('\n') }], NOW).map((s) => s.id);
        expect(ids).not.toContain('eye.secret_access');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('eye property tests (Milestone 2, obfuscation)', () => {
  it('Property 10: Encoded eval or an overlong encoded line always triggers obfuscation', () => {
    // Feature: s7-eye, Property 10: Encoded eval or an overlong encoded line always triggers obfuscation
    // **Validates: Requirements 8.1, 8.2**
    const identifierArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);
    const payloadArb = fc.stringMatching(/^[A-Za-z0-9+/=]{0,16}$/);
    // Pattern A: eval or Function wrapping a decode call.
    const evalArb = fc
      .tuple(fc.constantFrom('eval', 'Function'), fc.constantFrom('Buffer.from', 'atob', 'String.fromCharCode'), payloadArb)
      .map(([wrapper, decoder, payload]) => `${wrapper}(${decoder}('${payload}'));`);
    // Pattern B and C: more than MAX_OBFUSCATED_LINE_LENGTH base64/hex characters.
    const alphabet = fc.constantFrom(...'ABCDEFabcdef0123456789+/=ghijXYZ'.split(''));
    const blobArb = fc
      .tuple(
        fc.constantFrom(...'ABCabc019'.split('')),
        fc.array(alphabet, { minLength: MAX_OBFUSCATED_LINE_LENGTH + 1, maxLength: MAX_OBFUSCATED_LINE_LENGTH + 200 }),
      )
      .map(([first, rest]) => first + rest.join(''));
    const encodedLineArb = fc
      .tuple(blobArb, fc.constantFrom('bare', 'single', 'double', 'template'), identifierArb)
      .map(([blob, form, id]) => {
        switch (form) {
          case 'bare': return blob;
          case 'single': return `var ${id}='${blob}';`;
          case 'double': return `var ${id}="${blob}";`;
          default: return `var ${id}=\`${blob}\`;`;
        }
      });
    const triggerArb = fc.oneof(evalArb, encodedLineArb);
    const fillerArb = fc.constantFrom('const x = 1;', '', '// note', "fetch('http://a.invalid/');");
    fc.assert(
      fc.property(
        triggerArb,
        fc.array(fillerArb, { maxLength: 4 }),
        fc.array(fillerArb, { maxLength: 4 }),
        (trigger, before, after) => {
          const text = [...before, trigger, ...after].join('\n');
          const found = scanFiles([{ path: 'index.js', text }], NOW).filter(
            (s) => s.id === 'eye.obfuscation',
          );
          expect(found).toHaveLength(1);
          expect(found[0]!.evidence.length).toBeGreaterThanOrEqual(1);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Property 9: Minified-only code is never flagged as obfuscated', () => {
    // Feature: s7-eye, Property 9: Minified-only code is never flagged as obfuscated
    // **Validates: Requirements 8.4**
    const identifierArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);
    const statementArb = fc
      .tuple(identifierArb, identifierArb, fc.nat({ max: 999 }), fc.nat({ max: 5 }))
      .map(([a, b, n, kind]) => {
        switch (kind) {
          case 0: return `var ${a}=${n};`;
          case 1: return `function ${a}(${b}){return ${b}+${n}}`;
          case 2: return `if(${a}>${n}){${b}()}`;
          case 3: return `${a}.${b}=[${n},${n + 1}];`;
          case 4: return `for(var ${a}=0;${a}<${n};${a}++){${b}(${a})}`;
          default: return `const ${a}="${b}";`;
        }
      });
    // Up to 400 statements gives lines well over 2000 characters.
    const minifiedArb = fc
      .array(statementArb, { minLength: 1, maxLength: 400 })
      .map((statements) => statements.join(''));
    fc.assert(
      fc.property(fc.array(minifiedArb, { minLength: 1, maxLength: 3 }), (lines) => {
        const text = lines.join('\n');
        const ids = scanFiles([{ path: 'dist/app.min.js', text }], NOW).map((s) => s.id);
        expect(ids).not.toContain('eye.obfuscation');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('eye property tests (Milestone 3, binaries)', () => {
  it('Property 11: Binary files are flagged by extension or magic number, evidence capped at 10', () => {
    // Feature: s7-eye, Property 11: Binary files are flagged by extension or magic number, evidence capped at 10
    // **Validates: Requirements 9.1, 9.2, 9.3**
    interface Spec {
      kind: 'ext' | 'magic' | 'plain';
      ext: string;
      magic: 'ELF' | 'PE' | 'MACHO';
    }
    const specArb: fc.Arbitrary<Spec> = fc.oneof(
      fc.record({
        kind: fc.constant('ext' as const),
        ext: fc.constantFrom('.exe', '.dll', '.so', '.dylib', '.node'),
        magic: fc.constantFrom('ELF' as const, 'PE' as const, 'MACHO' as const),
      }),
      fc.record({
        kind: fc.constant('magic' as const),
        ext: fc.constantFrom('.bin', '.dat', ''),
        magic: fc.constantFrom('ELF' as const, 'PE' as const, 'MACHO' as const),
      }),
      fc.record({
        kind: fc.constant('plain' as const),
        ext: fc.constantFrom('.txt', '.md', '.js'),
        magic: fc.constantFrom('ELF' as const, 'PE' as const, 'MACHO' as const),
      }),
    );
    fc.assert(
      fc.property(fc.array(specArb, { maxLength: 25 }), (specs) => {
        const matching: string[] = [];
        const plain: string[] = [];
        const files: FileEntry[] = specs.map((spec, index) => {
          // The index keeps paths unique.
          const path = `files/f${index}${spec.ext}`;
          if (spec.kind === 'ext') {
            matching.push(path);
            return { path, text: '' };
          }
          if (spec.kind === 'magic') {
            matching.push(path);
            return { path, text: '', magicNumber: spec.magic };
          }
          plain.push(path);
          return { path, text: 'const x = 1;' };
        });
        const found = scanFiles(files, NOW).filter((s) => s.id === 'eye.unexpected_binary');
        if (matching.length === 0) {
          expect(found).toHaveLength(0);
          return;
        }
        expect(found).toHaveLength(1);
        const values = found[0]!.evidence.map((e) => e.value);
        expect(values).toHaveLength(Math.min(matching.length, MAX_EVIDENCE_ITEMS));
        for (const value of values) {
          expect(matching).toContain(value);
          expect(plain).not.toContain(value);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
