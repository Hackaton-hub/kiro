# Design Document

## Overview

The Eye is a `SignalProvider` (`eyeProvider`, organ `"eye"`) that performs static analysis on the files of a package and emits `eye.*` signals. It never decides a verdict; the Judge does (Requirement 11).

Analysis is split into two layers:

- **I/O layer** (`eyeProvider.collect`): resolves which files to read (fixtures offline, archive online in Milestone 3), reads them under caps and a timeout, and never throws.
- **Pure layer** (`scanFiles`): takes already-read file contents in memory and returns `Signal[]`. It has no disk, network or `Date.now()` access, so it is deterministic and directly testable with fast-check.

This split lets Milestone 1's property test exercise `scanFiles` with generated in-memory file trees instead of a real filesystem, and keeps `collect` as a thin, trustworthy wrapper around it.

Delivery stays phased as in requirements.md: Milestone 1 (fixtures, `eye.install_script`, `eye.network`, property test), Milestone 2 (`eye.secret_access`, `eye.obfuscation`, `eye.unexpected_binary`), Milestone 3 (online npm archive reading). This design covers all three; Milestone 3 is a sketch only, since no package is downloaded or executed in Milestone 1 scope.

No `SignalId` is added. `packages/core/src/types.ts` is not modified. The question of how the Judge should interpret an empty `eye.*` result (clean vs. not analysed) is tracked in `requirements.md` ("Open questions", items 1-4) and is not resolved by this design; it is owned by the Judge maintainer.

## Architecture

```mermaid
flowchart TD
  A[eyeProvider.collect ref, ctx] --> B{ctx.offline?}
  B -- true --> C[readFixtureFiles fixturesDir, normalizedName]
  B -- false, npm --> D[downloadArchive ref, ctx - Milestone 3]
  B -- false, pypi --> E[return empty list]
  C --> F[files: FileEntry list]
  D --> F
  F --> G[scanFiles files, ctx.now]
  G --> H[Signal list]
```

`collect` is the only place that touches `node:fs/promises` or the network. `scanFiles` is pure and organ-agnostic about I/O; it only knows about file paths and text.

## Components and Interfaces

### `packages/core/src/providers/eye.ts`

```ts
import type { CheckContext, PackageRef, Signal, SignalProvider, Strength } from '../types.js';

export interface FileEntry {
  path: string;   // relative path inside the package, forward slashes
  text: string;   // file content, text only
}

// Caps, named constants (Requirement 10.10, 10.11; applied offline too per imposed decision)
export const MAX_FILES = 2000;
export const MAX_FILE_BYTES = 1_000_000;        // per file, offline and online
export const MAX_ARCHIVE_BYTES = 20_000_000;    // compressed download size (Milestone 3)
export const MAX_DECOMPRESSED_BYTES = 100_000_000; // Milestone 3
export const MAX_ARCHIVE_ENTRIES = 5000;        // Milestone 3
export const MAX_EVIDENCE_ITEMS = 10;
export const MAX_OBFUSCATED_LINE_LENGTH = 2000;

// Strength table, proposal pending Judge-owner confirmation (requirements.md Q5)
export const SIGNAL_STRENGTH: Record<string, Strength> = {
  'eye.secret_access': 'decisive',
  'eye.install_script': 'strong',
  'eye.network': 'strong',
  'eye.obfuscation': 'strong',
  'eye.unexpected_binary': 'weak',
};

export function scanFiles(files: FileEntry[], now: Date): Signal[];

export const eyeProvider: SignalProvider = {
  organ: 'eye',
  async collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
    /* ... */
  },
};
```

`scanFiles` runs each detector (install script, network, secret access, obfuscation, unexpected binary) over the given files and concatenates their signals. Each detector is a small internal function; none is exported, to keep `eye.ts`'s public surface limited to what the contract and the tests need.

### `collect(ref, ctx)` — I/O layer

```ts
async function collect(ref: PackageRef, ctx: CheckContext): Promise<Signal[]> {
  try {
    const files = ctx.offline
      ? await readFixtureFiles(ctx.fixturesDir, ref.normalizedName, ctx.timeoutMs)
      : await readArchiveFiles(ref, ctx); // Milestone 3; returns [] for pypi today
    return scanFiles(files, ctx.now);
  } catch {
    return [];
  }
}
```

- `readFixtureFiles` builds `<fixturesDir>/eye/<ref.normalizedName>/`, and returns `[]` immediately when `ctx.fixturesDir` is undefined or the folder does not exist (Requirement 2.3, 2.4).
- It walks the folder recursively with `fs.readdir(dir, { withFileTypes: true })`. For each entry:
  - If `entry.isSymbolicLink()`, skip it (never follow symlinks, imposed decision).
  - If a directory, recurse.
  - If a regular file, `fs.lstat` to check size; skip (do not read) any file over `MAX_FILE_BYTES`; stop walking once `MAX_FILES` have been collected.
  - Read with `fs.readFile(path, 'utf8')`. If decoding/reading fails, skip that file and continue (Requirement 6.2).
- The whole walk races against `ctx.timeoutMs` using a deadline check (`Date.now() - start < ctx.timeoutMs`) between files, not a hard-coded value (Requirement 6.3, 6.4). On deadline, return the files collected so far; `scanFiles` still runs on a partial set.
- `collect` wraps everything in `try/catch` and returns `[]` on any unexpected error (Requirement 6.1), so it never throws.
- Nothing under `files/` is ever executed, imported, or `require`d — only read as UTF-8 text (Requirement 2.5, 2.6, security steering).

### Comment-aware lexer (shared by network, secret and obfuscation detectors)

```ts
// Replaces //, /* */ and content so far inside '…', "…", `…` strings is preserved as-is.
// Keeps newlines so reported line numbers stay accurate.
export function stripComments(source: string): string;
```

Known limitation: the lexer tracks regex literals (a `/` after an operator, an opening bracket, a separator or a keyword such as `return` starts one), but rare ambiguities remain (division or regex after `)` or `]`) and `${}` nesting inside templates is not tracked. These can only cause a missed detection on a single line, never a crash or a false safe verdict.

Algorithm: a single left-to-right scan with a small state machine (`code`, `inSingleQuote`, `inDoubleQuote`, `inTemplate`, `inLineComment`, `inBlockComment`, `inRegex`), handling `\` escapes inside strings. While in a string state, characters are copied through unchanged (so `"http://..."` keeps its `//`). While in a comment state, characters are replaced with a space, except `\n`, which is kept to preserve line numbers (Requirement 4.7, 4.8). This is intentionally a lexer, not a full parser: it is only asked to tell "comment" from "not comment", which it can do correctly because it tracks string boundaries.

### Detectors (internal functions in `eye.ts`)

All detectors take `files: FileEntry[]` (already filtered to the relevant extensions) and `now: Date`, and return `Signal[]`.

Every Evidence value or path that comes from the package goes through `safeEvidenceText` (control characters, zero-width and bidirectional override characters replaced by a space, 200 characters max), because the hook prints it in a terminal.

**`detectInstallScript(files, now)`** (Requirement 3)
- Finds `package.json` at the fixture/archive root. Parses with `JSON.parse` inside a `try/catch`; on parse failure or missing file, emits nothing and the overall scan continues (Requirement 3.5).
- Reads `scripts.preinstall`, `scripts.install`, `scripts.postinstall`. If any is present, emits one `eye.install_script` signal (not one per script key, so multiple install hooks still produce a single signal) whose summary names every hook found (e.g. "This package runs preinstall and postinstall scripts when it is installed."), with one pair of evidence items per hook present:
  - Evidence `{ label: 'script', value: '<command>', source: 'package.json', observedAt: now.toISOString() }`
  - Evidence `{ label: 'location', value: 'package.json:<line>', source: 'package.json', observedAt: ... }`, where `<line>` is found by scanning the raw text for the matched key (1-based line count of newlines before the match).

**`detectNetwork(files, now)`** (Requirement 4)
- Filters files to `.js`, `.cjs`, `.mjs`.
- Runs `stripComments` on each file's text.
- Matches, on the stripped text:
  - Module usage: `require('http')`, `require('https')`, `require('net')`, `require('dns')`, and the equivalent `import ... from 'http'` etc.
  - A call to `fetch(...)`.
  - A call like `http.get(...)`, `https.get(...)`, `https.request(...)`, `request(...)` (common `request`-library shape).
  - A literal `http://` or `https://` URL string that appears as an argument inside a call's parentheses, or as the argument to `new URL(...)`. A bare URL string elsewhere (e.g. assigned to a variable, inside a comment) does not count (Requirement 4.7; the comment case is handled by using the stripped text).
- Emits ONE `eye.network` signal for the whole analysis, carrying the Evidence_Location items of all matching files (max 10 in total, `MAX_EVIDENCE_ITEMS`), one item per match.

**`detectSecretAccess(files, now)`** (Requirement 7, Milestone 2)
- On stripped `.js`/`.cjs`/`.mjs` text, matches:
  - A string literal or path-building expression containing a `.ssh` or `.aws` path segment (regex over stripped text, e.g. `/[./]ssh[/'"`]/`-like patterns anchored to path separators, plus `os.homedir()` joined with `.ssh`/`.aws`).
  - A read of `.npmrc` (literal in a `fs.readFile`/`fs.readFileSync` call argument).
  - The whole `process.env` object enumerated or serialized: `JSON.stringify(process.env)`, `Object.keys/values/entries/getOwnPropertyNames(process.env)`, `for (... in process.env)`. Single reads, destructuring and `env: { ...process.env }` for a child process do not match (changed after review: the first rule, any use of `process.env` as a value, would have blocked many healthy build tools, since this signal is decisive).
- One `eye.secret_access` signal, Evidence_Location per match (cap 10). Evidence never includes file content beyond the matched line reference (Requirement 7.7) — the `value` is the location string, never the secret file's content.

**`detectObfuscation(files, now)`** (Requirement 8, Milestone 2)
- Pattern A: `eval(` combined with a decode call in the same statement (`Buffer.from(`, `.toString('base64'` / `'hex'`, `atob(`) — matched as `eval\s*\([^)]*\b(Buffer\.from|atob|fromCharCode)\b` over stripped text.
- Pattern B: any single line of stripped text longer than `MAX_OBFUSCATED_LINE_LENGTH` characters that looks like encoded text (base64/hex alphabet only, no spaces) — minified-but-readable JS is excluded by also requiring the line to contain no whitespace and no `;`/`{`/`}` (so plain minification, which still has those tokens, is not flagged; Requirement 8.4).
- Pattern C (added after review): a quoted string of more than `MAX_OBFUSCATED_LINE_LENGTH` base64 or hex characters, because real obfuscated code keeps its payload in a string and pattern B (the whole line is base64) almost never fires. Pattern A also accepts `Function(` (as in `new Function(atob(s))()`). Data URIs do not match because of their `data:` prefix.
- One `eye.obfuscation` signal, Evidence_Location per match (cap 10).

**`detectUnexpectedBinary(files, now)`** (Requirement 9, Milestone 2)
- For every file (not just JS), checks the extension against `.exe`, `.dll`, `.so`, `.dylib`, `.node`.
- For files without a listed extension, `scanFiles` needs the first bytes, not decoded text; see "Binary files and the FileEntry model" below.
- One `eye.unexpected_binary` signal, one Evidence item per binary file (`value` = file path), cap 10.

### Binary files and the `FileEntry` model

`FileEntry.text` is declared as `string`, matching "Package_Files... read as text only" (Requirement 2.5) for the detectors that need source text. Binary detection does not need decoded text, only a magic-number check on the first bytes. `collect` reads every file as UTF-8 for the common case, but for files whose extension is unknown or binary-looking, it peeks at the first 4 bytes via a small pre-read (`fs.open` + `read` for the header, or `Buffer.from(text, 'utf8')` re-encoded) before deciding; to keep `scanFiles` pure and simple, `collect` does the magic-number sniffing itself and passes the result in as a lightweight sidecar:

```ts
export interface FileEntry {
  path: string;
  text: string;         // '' for files collect decided not to decode (binaries)
  magicNumber?: 'ELF' | 'PE' | 'MACHO'; // set by collect when sniffed, Requirement 9.2
}
```

`collect` reads the first 4 bytes of any file whose extension is not a known text extension, checks for `\x7fELF` (ELF), `MZ` (PE), or `\xfe\xed\xfa\xce` / `\xcf\xfa\xed\xfe` (Mach-O, 32/64-bit, either endianness), and sets `magicNumber` accordingly without reading the rest of the file (Requirement 9.4). `detectUnexpectedBinary` in `scanFiles` only inspects `path` (for listed extensions) and `magicNumber` (for the rest); it never inspects `text` for binary files.

### `demoStore`-equivalent: fixture packages on disk

Location: `demo/fixtures/eye/<name>/`, outside `pnpm-workspace.yaml` packages (confirmed above: only `packages/*` and `apps/*` are workspace roots, so `demo/fixtures/eye/**` is already excluded; Requirement 1.7 needs no change to `pnpm-workspace.yaml`).

```
demo/fixtures/eye/
├── demo-healthy-lib/
│   └── package.json                 # no scripts, no network
├── demo-possessed-lib/
│   ├── package.json                 # "postinstall": "node scripts/postinstall.js"
│   └── scripts/
│       └── postinstall.js           # writes a marker file; line 7: fetch('http://phantom-demo.invalid/')
└── demo-snooper-lib/
    ├── package.json
    ├── index.js                     # reads ./fake-home/.ssh/id_rsa
    └── fake-home/
        └── .ssh/
            └── id_rsa                # "Not a real key. Phantom Imports demo."
```

`scripts/postinstall.js` is written so line 7 is exactly the `fetch('http://phantom-demo.invalid/')` call, with the marker-file write on an earlier line, matching Requirement 1.3 and 4.5 precisely.

## Data Models

No new types. Only `Signal`, `Evidence`, `SignalProvider`, `CheckContext`, `PackageRef` from `packages/core/src/types.ts` are used, imported with `import type`. The module-local `FileEntry` interface is not part of the contract and is not exported from `packages/core`'s public `index.ts` (it stays internal to `eye.ts`, or is exported only if the test file needs it directly for unit tests of `scanFiles`).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Prework summary

Acceptance criteria were screened for PBT suitability. `scanFiles` is a pure function from a generated file tree to a signal list, which is exactly the shape PBT targets. Criteria about fixture content (Requirement 1), exact wiring to `fs` (Requirement 2), the two worked examples on `demo-possessed-lib`/`demo-healthy-lib` (4.5, 4.6), and the open questions are examples or integration-style checks, not universal properties, and are covered by unit tests instead.

### Property 1: Every signal has well-formed evidence and organ

For all generated file trees (arbitrary paths and text content, including empty input), `scanFiles` never throws, and every `Signal` it returns has `organ === 'eye'`, `evidence.length >= 1`, every `Evidence.observedAt` equal to the `now` argument's ISO string, and `id` one of the five `eye.*` signal IDs.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 6.5**

### Property 2: No install script, no install-script signal

For all file trees whose `package.json` (if present) parses as JSON and whose `scripts` object (if present) contains none of `preinstall`, `install`, `postinstall`, `scanFiles` never emits `eye.install_script`.

**Validates: Requirements 3.4**

### Property 3: An install script is always flagged, with the right evidence

For all file trees whose `package.json` is valid JSON and declares at least one of `preinstall`, `install`, `postinstall` with a non-empty string command, `scanFiles` emits exactly one `eye.install_script` signal whose evidence contains the declared command (label `script`) and an Evidence_Location on `package.json`.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 4: Invalid `package.json` never crashes and never flags an install script

For all strings used as the content of a file at path `package.json` (including malformed JSON and missing file), `scanFiles` returns without throwing and emits no `eye.install_script` signal from that file.

**Validates: Requirements 3.5, 6.1, 6.2**

### Property 5: Network access inside a string literal is detected only when passed to a call, never from a comment

For all generated JavaScript snippets built from a grammar that places a literal `http://`/`https://` URL either (a) as the argument of a network call (`fetch`, `http.get`, `https.get`, `https.request`, `request`), (b) as the argument of `new URL(...)`, (c) assigned to a bare variable or passed to a non-network call such as `console.log`, or (d) inside a `//` or `/* */` comment, `scanFiles` emits `eye.network` if and only if the URL appears in case (a) or (b).

**Validates: Requirements 4.1, 4.3, 4.7, 4.8**

### Property 6: Network evidence is capped at 10 items

For all file trees containing any number of network-access matches across any number of files, `scanFiles` emits exactly one `eye.network` signal, and its evidence array never exceeds `MAX_EVIDENCE_ITEMS` (10) items in total.

**Validates: Requirements 4.2**

### Property 7: Single `process.env` property reads never trigger secret access

For all JavaScript snippets that only read single properties of `process.env` (`process.env.<identifier>`) any number of times, and contain no `.ssh`/`.aws` path segment and no `.npmrc` read, `scanFiles` never emits `eye.secret_access`.

**Validates: Requirements 7.4**

### Property 8: An enumerated or serialized `process.env` is always flagged, common uses never are, and no secret content leaks

For all JavaScript snippets that enumerate or serialize the whole `process.env` (`JSON.stringify`, `Object.keys/values/entries`, `for ... in`) at least once, `scanFiles` emits one `eye.secret_access` signal whose evidence values are locations (`path:line`), never containing any text of the matched line or any file content. For all snippets that only read single properties, destructure `process.env` or pass it to a child process, `scanFiles` emits no `eye.secret_access`.

**Validates: Requirements 7.3, 7.7**

### Property 9: Minified-only code is never flagged as obfuscated

For all JavaScript snippets built by joining short valid statements with no extra whitespace (minification-shaped, containing `;`, `{` or `}` tokens) and containing neither an `eval`+decode pattern nor an encoded line over 2000 characters with no such tokens, `scanFiles` never emits `eye.obfuscation`.

**Validates: Requirements 8.4**

### Property 10: Encoded `eval` or an overlong encoded line always triggers obfuscation

For all JavaScript snippets containing either an `eval(...)` call wrapping a `Buffer.from`/`atob`/`fromCharCode` decode, or a single line longer than 2000 characters composed only of base64/hex characters with no whitespace or structural tokens, `scanFiles` emits one `eye.obfuscation` signal.

**Validates: Requirements 8.1, 8.2**

### Property 11: Binary files are flagged by extension or magic number, evidence capped at 10

For all generated file sets where each file either (a) has an extension in `.exe`, `.dll`, `.so`, `.dylib`, `.node`, or (b) carries a sniffed `magicNumber` of `ELF`, `PE` or `MACHO`, or (c) is plain text with neither, `scanFiles` emits `eye.unexpected_binary` evidence for exactly the files matching (a) or (b), capped at 10 items, and never for files matching (c).

**Validates: Requirements 9.1, 9.2, 9.3**

### Property 12: Unsafe archive entry paths are rejected

For all strings that contain a `..` path segment, start with `/`, contain a NUL byte, or are empty, `isSafeEntryPath` returns `false`.

**Validates: Requirements 10.6**

### Property 13: Malformed or hostile archives are harmless (team invariant I7)

For all byte sequences used as an archive (including truncated gzip, corrupt tar headers, oversized entries, and entry names with `..` or a leading `/`), the archive-reading path never throws, never writes to disk, never hands an unsafe entry path to `scanFiles`, and returns either an empty list or the signals from the safe entries read before the error.

**Validates: Requirements 10.5, 10.6, 10.7, 10.8**

### Reflection on redundancy

Properties were checked for redundancy before finalizing:

- Properties 2 and 3 (install script absent/present) are kept separate rather than merged, because they assert opposite outcomes (no signal vs. a signal with specific evidence) and a single merged property would hide a regression where the detector fires unconditionally.
- Property 1 (generic well-formedness: organ, evidence, no throw) is a cross-cutting invariant that holds regardless of which detector produced the signal; it is not redundant with Properties 3, 8, 10, 11 because those assert detector-specific *triggering* conditions, while Property 1 asserts a structural invariant over *whatever* signals come out, including combinations across detectors in the same file tree.
- Property 4 (invalid `package.json` never crashes) subsumes what would otherwise be a separate "no throw on malformed input" property for that one file; it is intentionally scoped narrowly to `package.json` because Requirement 6's no-throw guarantee is already covered at the whole-tree level by Property 1.
- Requirement 10 is covered by Property 12 (isSafeEntryPath, pure) and Property 13 (hostile archives), both separate from scanFiles properties.

## Error Handling

- `collect` never throws: every I/O operation (`readdir`, `lstat`, `readFile`, future archive download/decompress) is inside a `try/catch` that falls back to returning signals accumulated so far, or `[]` (Requirement 6.1, 6.2).
- Per-file failures (unreadable, not valid UTF-8, exceeds `MAX_FILE_BYTES`) cause that file to be skipped, not the whole scan to abort (Requirement 6.2).
- Timeout: `collect` checks elapsed time against `ctx.timeoutMs` between file reads (and, in Milestone 3, during decompression); on expiry it stops early and runs `scanFiles` on whatever was collected (Requirement 6.3, 6.4).
- `scanFiles` itself does not throw on malformed input (bad JSON, binary garbage decoded as text, empty arrays); detectors wrap any per-file parsing (e.g. `JSON.parse`) in `try/catch` and skip that file on failure.
- `eyeProvider.collect` never emits a favourable signal; on any failure path, it returns fewer signals or none, never a signal implying safety (Requirement 5.6, security steering fail-safe rule). The resulting ambiguity between "clean" and "not analysed" is a known, tracked open question (requirements.md), not resolved by Eye.

## Testing Strategy

**Unit tests — `packages/core/test/eye.test.ts`**
- `demo-healthy-lib`: `collect`/`scanFiles` returns `[]` (Requirement 4.6).
- `demo-possessed-lib`: returns both `eye.install_script` and `eye.network`, with the network Evidence_Location equal to `scripts/postinstall.js:7` (Requirement 4.5).
- `demo-snooper-lib`: returns `eye.secret_access` with an Evidence_Location on the line reading `fake-home/.ssh/id_rsa`.
- `stripComments`: a URL inside `//` and `/* */` comments is removed; a URL inside a string literal (including one containing `//`) survives unchanged; line count is preserved.
- Invalid `package.json` (malformed JSON, missing file): no `eye.install_script`, no throw.
- `ctx.offline === true` with `ctx.fixturesDir` undefined, and with a fixture folder that does not exist: both return `[]`.
- A single `process.env.X` read: no `eye.secret_access`.
- A minified one-line file with no obfuscation pattern: no `eye.obfuscation`.
- A file with a `.node` extension and a file with an ELF magic number but no extension: both produce `eye.unexpected_binary`; a plain `.txt` file does not.

**Property tests — `packages/core/test/eye.property.test.ts`** (fast-check, `numRuns: 100` minimum)

Each test is tagged with a comment naming the design property, for example:

```ts
// Feature: s7-eye, Property 1: every signal has organ 'eye', at least one evidence item,
// observedAt equal to now, and scanFiles never throws.
test('property 1: well-formed signals', () => {
  fc.assert(
    fc.property(fileTreeArbitrary, (files) => {
      const now = new Date();
      const signals = scanFiles(files, now);
      for (const s of signals) {
        expect(s.organ).toBe('eye');
        expect(s.evidence.length).toBeGreaterThanOrEqual(1);
        expect(s.evidence.every((e) => e.observedAt === now.toISOString())).toBe(true);
      }
    }),
    { numRuns: 100 },
  );
});
```

Each of Properties 1-13 above gets one such test, with a generator shaped to the property (e.g. Property 5 uses a small grammar generator producing JS snippets with a URL placed in one of the four positions; Property 11 uses a generator over `FileEntry[]` with controlled extensions and `magicNumber` tags). No property is implemented with more than one test, per the "single property-based test per property" rule.

No library is added beyond `fast-check` and `vitest`, already dependencies of `packages/core`. Milestone 1 introduces no new dependency, per the imposed decision.

**Fixtures**: `demo/fixtures/eye/demo-healthy-lib/`, `demo-possessed-lib/`, `demo-snooper-lib/`, as laid out above. They contain no real malware and no content resembling a real key (Requirement 1.6); `fake-home/.ssh/id_rsa` is the literal string `Not a real key. Phantom Imports demo.`.

**Safety during tests**: nothing under `demo/fixtures/eye/` is ever `require`d, imported, or executed by the test suite or by `collect`/`scanFiles` — only read as text, consistent with the security steering's "never install, import, require or execute a package being analysed."

### Milestone 3 sketch (online npm archive reading)

Not implemented in this design's Milestone 1/2 scope; sketched for continuity with Requirement 10.

- `downloadArchive(ref, ctx)`: `fetch` the npm tarball URL (resolved from the registry metadata already fetched by the `registry` provider, or re-resolved here) with an identifiable `User-Agent` header. Stream the response, counting bytes; abort (via `AbortController`) once `MAX_ARCHIVE_BYTES` is exceeded or `ctx.timeoutMs` elapses, returning `[]` on either case (Requirement 10.3, 10.4).
- Decompression: pipe the downloaded buffer through `node:zlib`'s gunzip, entirely in memory (no temp file), then parse the resulting tar stream with a small hand-written tar reader (fixed 512-byte header blocks: name, size, type; no external tar library, per the imposed decision). Track cumulative decompressed bytes and entry count against `MAX_DECOMPRESSED_BYTES` and `MAX_ARCHIVE_ENTRIES`; stop and return `[]` if either is exceeded mid-stream (Requirement 10.12, 10.13).
- Path safety: any entry whose name contains `..` or starts with `/` is skipped, never written anywhere and never handed to `scanFiles` (Requirement 10.6). Nothing is written to disk at any point (Requirement 10.5); this also means no cleanup step is needed, unlike the archive-reading security rule for on-disk temp extraction, since the whole read stays in memory.
- A malformed archive (bad gzip header, truncated tar) causes the reader to stop and return whatever `FileEntry[]` was assembled before the error, then `scanFiles` runs on that partial set — never a throw (Requirement 10.7, 10.8).
- `ref.ecosystem === 'pypi'` with `ctx.offline === false` returns `[]` immediately; no sdist/wheel handling in Milestone 3 (Requirement 10.14).
- Testing for this milestone is integration-shaped (INTEGRATION classification, not PBT): 1-3 examples with a small in-memory fake tarball (crafted bytes, not a real download) exercising the size caps, the entry-count cap, and the `..`/`/` path rejection, plus one property test if useful for the tar-entry-name validator alone (pure function `isSafeEntryPath(name: string): boolean`), kept separate from `scanFiles`'s existing properties.
- Tar names: an entry name is the ustar `prefix` field (155 bytes) + `/` + the `name` field (when `prefix` is non-empty). Process only regular files; links, symlinks, devices and other types are ignored.
- Tar sizes: an unreadable, negative or non-octal size field stops the read as a malformed archive (partial result, Requirement 10.7); the reader always advances, so no input can cause an infinite loop.
- npm entries start with `package/` (some archives use another name, such as `node/`): strip the top folder shared by all entries before calling `scanFiles`. Run the path safety check again on the stripped path: `package//etc/passwd` is safe as a whole but becomes `/etc/passwd` once `package/` is removed, so it is skipped (found by Property 13).
- Download: accept only an `https://` archive URL on host `registry.npmjs.org`, otherwise return `[]`; do not follow a redirect to another host (use `redirect: 'manual'` and re-check the host).
- Tests: every Milestone 3 test uses an injected `fetch` and tar archives built in memory (`helpers/fakeTar.ts`); no real network call.
