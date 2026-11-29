// Generators for the s1-parser property tests.
// A segment is built from independent units that are shuffled as a whole:
// a Value_Option is always one two-token unit, so a Registry_Package can
// never end up right after it and be consumed as its value.

import fc from 'fast-check';
import type { Ecosystem } from '../src/types.js';

export interface ExpectedPackage {
  /** The token exactly as written in the command. */
  token: string;
  name: string;
  version?: string;
}

export interface StructuredSegment {
  ecosystem: Ecosystem;
  /** Full segment, Segment_Prefix included. This is the expected `rawCommand`. */
  segment: string;
  /** Registry packages in command order, repeats included. */
  packages: ExpectedPackage[];
  /** Non_Registry_Spec tokens placed in the segment. */
  nonRegistrySpecs: string[];
}

const NPM_COMMANDS = [
  'npm i',
  'npm install',
  'npm add',
  'pnpm add',
  'pnpm i',
  'pnpm install',
  'yarn add',
  'bun add',
] as const;

const PYPI_COMMANDS = [
  'pip install',
  'pip3 install',
  'python -m pip install',
  'python3 -m pip install',
  'py -m pip install',
  'uv add',
  'uv pip install',
  'poetry add',
] as const;

const lowerWord = (maxExtra: number): fc.Arbitrary<string> =>
  fc
    .tuple(
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
      fc.stringMatching(new RegExp(`^[a-z0-9]{0,${maxExtra}}$`)),
    )
    .map(([head, tail]) => head + tail);

const npmName: fc.Arbitrary<string> = fc.oneof(
  lowerWord(8),
  fc.tuple(lowerWord(6), lowerWord(6)).map(([a, b]) => `${a}-${b}`),
  fc.tuple(lowerWord(6), lowerWord(6)).map(([scope, pkg]) => `@${scope}/${pkg}`),
);

const npmVersion: fc.Arbitrary<string> = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30), fc.constantFrom('', '^', '~'))
  .map(([a, b, c, range]) => `${range}${a}.${b}.${c}`);

const npmPackage: fc.Arbitrary<ExpectedPackage> = fc.oneof(
  npmName.map((name): ExpectedPackage => ({ token: name, name })),
  fc
    .tuple(npmName, npmVersion)
    .map(([name, version]): ExpectedPackage => ({ token: `${name}@${version}`, name, version })),
);

const pypiVersion: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('==', '>=', '<=', '~=', '!='), fc.nat(30), fc.nat(30))
  .map(([op, a, b]) => `${op}${a}.${b}`);

const pypiPackage: fc.Arbitrary<ExpectedPackage> = fc.oneof(
  lowerWord(8).map((name): ExpectedPackage => ({ token: name, name })),
  fc
    .tuple(lowerWord(8), pypiVersion)
    .map(([name, version]): ExpectedPackage => ({ token: `${name}${version}`, name, version })),
  fc
    .tuple(lowerWord(8), lowerWord(6))
    .map(([name, extra]): ExpectedPackage => ({ token: `${name}[${extra}]`, name })),
);

const plainOption: fc.Arbitrary<string[]> = fc
  .constantFrom('--save-dev', '-D', '-g', '--no-cache-dir', '--upgrade', '--quiet', '--legacy-peer-deps')
  .map((option) => [option]);

const optionValue = fc.constantFrom('https://r.example/simple', 'requirements.txt', './vendor', '/tmp/dir');

// The value is never a Registry_Package.
const valueOptionPair: fc.Arbitrary<string[]> = fc
  .tuple(
    fc.constantFrom('--registry', '--index-url', '--extra-index-url', '-i', '-r', '-c', '-e', '--editable', '--target'),
    optionValue,
  )
  .map(([option, value]) => [option, value]);

const fusedValueOption: fc.Arbitrary<string[]> = fc
  .tuple(fc.constantFrom('--registry', '--index-url', '--extra-index-url', '--target'), optionValue)
  .map(([option, value]) => [`${option}=${value}`]);

const optionUnit: fc.Arbitrary<string[]> = fc.oneof(plainOption, valueOptionPair, fusedValueOption);

const nonRegistrySpec: fc.Arbitrary<string> = fc.oneof(
  lowerWord(8).map((s) => `./${s}`),
  lowerWord(8).map((s) => `../${s}`),
  lowerWord(8).map((s) => `/opt/${s}`),
  lowerWord(8).map((s) => `~/${s}`),
  lowerWord(8).map((s) => `https://example.com/${s}.tgz`),
  lowerWord(8).map((s) => `git+https://example.com/${s}.git`),
  fc.tuple(lowerWord(6), lowerWord(6)).map(([u, r]) => `github:${u}/${r}`),
  fc.tuple(lowerWord(6), lowerWord(6)).map(([u, r]) => `${u}/${r}`),
  lowerWord(8).map((s) => `${s}-1.0.0.whl`),
  lowerWord(8).map((s) => `${s}.tar.gz`),
);

const segmentPrefix: fc.Arbitrary<string[]> = fc
  .tuple(
    fc.boolean(),
    fc.array(
      fc
        .tuple(fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,6}$/), fc.stringMatching(/^[a-z0-9]{1,6}$/))
        .map(([key, value]) => `${key}=${value}`),
      { maxLength: 3 },
    ),
  )
  .map(([sudo, assignments]) => (sudo ? ['sudo', ...assignments] : assignments));

interface Unit {
  tokens: string[];
  pkg?: ExpectedPackage;
  spec?: string;
}

function buildFor(
  ecosystem: Ecosystem,
  commands: readonly string[],
  pkg: fc.Arbitrary<ExpectedPackage>,
): fc.Arbitrary<StructuredSegment> {
  const packageUnit = pkg.map((p): Unit => ({ tokens: [p.token], pkg: p }));
  const optionOnly = optionUnit.map((tokens): Unit => ({ tokens }));
  const specUnit = nonRegistrySpec.map((s): Unit => ({ tokens: [s], spec: s }));

  return fc
    .tuple(
      segmentPrefix,
      fc.constantFrom(...commands),
      fc.array(packageUnit, { maxLength: 5 }),
      fc.array(optionOnly, { maxLength: 4 }),
      fc.array(specUnit, { maxLength: 3 }),
    )
    .chain(([prefix, command, pkgUnits, optionUnits, specUnits]) => {
      const units = [...pkgUnits, ...optionUnits, ...specUnits];
      return fc
        .shuffledSubarray(units, { minLength: units.length, maxLength: units.length })
        .map((ordered): StructuredSegment => {
          const segment = [...prefix, command, ...ordered.flatMap((u) => u.tokens)].join(' ');
          const packages = ordered.flatMap((u) => (u.pkg ? [u.pkg] : []));
          const nonRegistrySpecs = ordered.flatMap((u) => (u.spec !== undefined ? [u.spec] : []));
          return { ecosystem, segment, packages, nonRegistrySpecs };
        });
    });
}

/** One Install_Command segment with its expected packages, in order. */
export const structuredSegment: fc.Arbitrary<StructuredSegment> = fc.oneof(
  buildFor('npm', NPM_COMMANDS, npmPackage),
  buildFor('pypi', PYPI_COMMANDS, pypiPackage),
);

const NON_INSTALL_SEGMENTS = [
  'npm view',
  'npm run',
  'npm ci',
  'npm test',
  'pip list',
  'pip show',
  'pip freeze',
  'yarn',
  'yarn install',
  'git status',
  'ls -la',
  'echo hello',
  'cat file.txt',
  'node index.js',
  'python script.py',
] as const;

// Only these words are generated as arguments, so no install keyword can appear.
const plainArg = fc.constantFrom('react', 'requests', 'a;b', 'x', '--flag', '-v', 'file.txt', 'lodash@4');

/** Command strings made only of segments that are not Install_Commands. */
export const commandWithoutInstall: fc.Arbitrary<string> = fc
  .array(
    fc
      .tuple(fc.constantFrom(...NON_INSTALL_SEGMENTS), fc.array(plainArg, { maxLength: 2 }))
      .map(([head, args]) => [head, ...args.map((a) => (a.includes(';') ? `"${a}"` : a))].join(' ')),
    { minLength: 1, maxLength: 4 },
  )
  .chain((segments) =>
    fc
      .array(fc.constantFrom(' && ', ' || ', ' ; ', ' | '), {
        minLength: segments.length - 1,
        maxLength: segments.length - 1,
      })
      .map((joiners) => segments.reduce((acc, seg, i) => acc + (joiners[i - 1] ?? '') + seg)),
  );
