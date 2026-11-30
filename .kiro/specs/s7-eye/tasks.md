# Implementation Plan: S7 Eye

## Overview

The Eye (`eyeProvider` in `packages/core/src/providers/eye.ts`) is built in three milestones. Language: TypeScript (strict, Node 20+), as used in design.md. All tasks are required, including tests and property tests. Each task touches one file or one function so it can be run on its own.

Global rules for every task:

- `packages/core/src/types.ts` is never modified. No new `SignalId`. No new dependency.
- Fake packages under `demo/fixtures/eye/` are never executed, imported or required, not even in tests. They are only read as text.
- Tests never call the real network. Tests live in `packages/core/test/` (`eye.test.ts`, `eye.property.test.ts`, plus `eye.archive.test.ts`, `eye.archive.property.test.ts` and `helpers/fakeTar.ts` for Milestone 3).
- Every property test carries the comment tag `Feature: s7-eye, Property N: <title>`, targets `scanFiles` unless stated otherwise, and uses fast-check with `numRuns >= 100`.
- A milestone is done only when `pnpm lint` and `pnpm test` pass.

## Tasks

## Milestone 1: Offline detection of install scripts and network access

- [x] 1. Create the harmless fake packages
  - [x] 1.1 Create `demo/fixtures/eye/demo-healthy-lib/`
    - Add `package.json` with no `scripts` field and `index.js` with no network access and no install script
    - _Requirements: 1.1, 1.6_

  - [x] 1.2 Create `demo/fixtures/eye/demo-possessed-lib/`
    - Add `package.json` with `"postinstall": "node scripts/postinstall.js"`
    - Add `scripts/postinstall.js`: write a marker file, and put `fetch('http://phantom-demo.invalid/')` exactly on line 7
    - _Requirements: 1.2, 1.3, 1.6_

  - [x] 1.3 Create `demo/fixtures/eye/demo-snooper-lib/`
    - Add `package.json`, `index.js` reading `./fake-home/.ssh/id_rsa`, and `fake-home/.ssh/id_rsa` containing exactly `Not a real key. Phantom Imports demo.`
    - _Requirements: 1.4, 1.5, 1.6_

  - [x] 1.4 Confirm the fixtures stay outside the pnpm workspace
    - Check `pnpm-workspace.yaml` does not match `demo/fixtures/eye/**`; edit it only if it does
    - _Requirements: 1.7_

- [x] 2. Create the Eye module base and the comment stripper
  - [x] 2.1 Create `packages/core/src/providers/eye.ts` skeleton
    - Export `FileEntry`, the named constants (`MAX_FILES`, `MAX_FILE_BYTES`, `MAX_ARCHIVE_BYTES`, `MAX_DECOMPRESSED_BYTES`, `MAX_ARCHIVE_ENTRIES`, `MAX_EVIDENCE_ITEMS`, `MAX_OBFUSCATED_LINE_LENGTH`) and `SIGNAL_STRENGTH`
    - Export `scanFiles(files, now)` returning `[]` and `eyeProvider` (organ `eye`) whose `collect` returns `[]`; import types with `import type` from `../types.js`
    - _Requirements: 5.1, 5.2, 10.10, 10.11, 11.1, 11.2, 11.3, 11.4_

  - [x] 2.2 Implement `stripComments(source)` in `eye.ts`
    - Single-pass state machine (code, single quote, double quote, template, line comment, block comment) with `\` escapes
    - Replace comment characters with spaces, keep `\n` so line numbers stay correct, keep string contents untouched
    - _Requirements: 4.7, 4.8_

  - [x] 2.3 Write unit tests for `stripComments` in `packages/core/test/eye.test.ts`
    - URL in `//` and `/* */` comments is removed
    - URL in a string literal, including one containing `//`, survives
    - Line count is preserved
    - _Requirements: 4.7, 4.8_

- [x] 3. Implement the Milestone 1 detectors
  - [x] 3.1 Implement `detectInstallScript(files, now)` in `eye.ts` and call it from `scanFiles`
    - Parse `package.json` in try/catch; one `eye.install_script` signal with strength from `SIGNAL_STRENGTH`
    - Evidence: `script` item with the command, and a `package.json:<line>` location item; `observedAt` is `now.toISOString()`
    - Missing or invalid JSON emits nothing and does not stop the scan
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 5.3, 5.4, 5.5, 5.7_

  - [x] 3.2 Implement `detectNetwork(files, now)` in `eye.ts` and call it from `scanFiles`
    - Only `.js`, `.cjs`, `.mjs`; run `stripComments` first
    - Match `http`/`https`/`net`/`dns` modules with or without the `node:` prefix, e.g. `require('https')`, `require('node:https')`, `import ... from 'node:https'`; match `fetch(...)`, `http.get`/`https.get`/`request` calls, and `http(s)://` literals passed to a call or `new URL`
    - One `eye.network` signal with one `path:line` evidence item per match, at most `MAX_EVIDENCE_ITEMS`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.7, 4.8, 5.3, 5.4, 5.5, 5.7_

- [x] 4. Implement offline `collect`
  - [x] 4.1 Implement `readFixtureFiles` path resolution in `eye.ts`
    - Build `<fixturesDir>/eye/<ref.normalizedName>/`; return `[]` when `ctx.fixturesDir` is undefined or the folder does not exist
    - _Requirements: 2.1, 2.3, 2.4_

  - [x] 4.2 Implement the folder walk in `readFixtureFiles`
    - `readdir` with `withFileTypes`; skip symlinks; recurse into directories
    - `lstat` before reading; skip files over `MAX_FILE_BYTES`; stop at `MAX_FILES`
    - Read as UTF-8 text only; skip a file that cannot be read; never execute or import anything
    - _Requirements: 2.5, 2.6, 6.2_

  - [x] 4.3 Add the time limit to `readFixtureFiles`
    - Check elapsed time against `ctx.timeoutMs` between files; return the files read so far on expiry; no hard-coded timeout
    - _Requirements: 6.3, 6.4_

  - [x] 4.4 Implement `eyeProvider.collect` in `eye.ts`
    - Offline: `readFixtureFiles` then `scanFiles`; online: return `[]` for now
    - Wrap everything in try/catch and return `[]` on error; make no outgoing network call when offline
    - _Requirements: 2.2, 6.1, 5.6_

  - [x] 4.5 Export `eyeProvider` from the `packages/core` public index
    - Follow the existing export pattern in `packages/core/src/index.ts`
    - _Requirements: 11.4_

- [x] 5. Write Milestone 1 unit tests in `packages/core/test/eye.test.ts`
  - [x] 5.1 Test the three fake packages through `eyeProvider.collect` with `offline: true` and `fixturesDir: demo/fixtures`
    - `demo-healthy-lib` returns `[]`
    - `demo-possessed-lib` returns `eye.install_script` and `eye.network`, with network location `scripts/postinstall.js:7`
    - `demo-snooper-lib` returns no Milestone 1 signal yet (its `eye.secret_access` check is added in Milestone 2)
    - Every signal has organ `eye`, at least one evidence item and `observedAt` equal to `ctx.now`
    - _Requirements: 4.5, 4.6, 5.2, 5.3, 5.4_

  - [x] 5.2 Test the comment and invalid JSON edge cases through `scanFiles`
    - URL only inside a comment gives no `eye.network`
    - Malformed `package.json` and missing `package.json` give no `eye.install_script`, no throw, and other files are still analysed
    - Package with no install script gives no `eye.install_script`
    - All of these forms give `eye.network`: `require('https')`, `require('node:https')`, `import x from 'node:https'`, and the same prefix variants (with and without `node:`) for `http`, `net` and `dns`
    - _Requirements: 3.4, 3.5, 4.1, 4.3, 4.7, 4.8_

  - [x] 5.3 Test the offline edge cases through `collect`
    - `fixturesDir` undefined gives `[]`; missing fixture folder gives `[]`
    - A symlink inside a temporary fixture folder is skipped; a file over `MAX_FILE_BYTES` is skipped
    - A tiny `timeoutMs` returns without throwing
    - _Requirements: 2.3, 2.4, 6.1, 6.2, 6.3, 6.4_

- [x] 6. Write Milestone 1 property tests in `packages/core/test/eye.property.test.ts`
  - [x] 6.1 Write the property test for Property 1
    - Add the shared `FileEntry[]` arbitrary
    - **Property 1: Every signal has well-formed evidence and organ**
    - Tag: `Feature: s7-eye, Property 1: Every signal has well-formed evidence and organ`; `numRuns >= 100`
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 6.5**

  - [x] 6.2 Write the property test for Property 2
    - **Property 2: No install script, no install-script signal**
    - Tag: `Feature: s7-eye, Property 2: No install script, no install-script signal`; `numRuns >= 100`
    - **Validates: Requirements 3.4**

  - [x] 6.3 Write the property test for Property 3
    - **Property 3: An install script is always flagged, with the right evidence**
    - Tag: `Feature: s7-eye, Property 3: An install script is always flagged, with the right evidence`; `numRuns >= 100`
    - **Validates: Requirements 3.1, 3.2, 3.3**

  - [x] 6.4 Write the property test for Property 4
    - **Property 4: Invalid package.json never crashes and never flags an install script**
    - Tag: `Feature: s7-eye, Property 4: Invalid package.json never crashes and never flags an install script`; `numRuns >= 100`
    - **Validates: Requirements 3.5, 6.1, 6.2**

  - [x] 6.5 Write the property test for Property 5
    - Use a small grammar generator placing a URL as the argument of a network call (fetch, http.get, https.request, request), a `new URL` argument, a bare variable, a `console.log` argument, or inside a comment
    - **Property 5: Network access inside a string literal is detected only when passed to a call, never from a comment**
    - Tag: `Feature: s7-eye, Property 5: Network access inside a string literal is detected only when passed to a call, never from a comment`; `numRuns >= 100`
    - **Validates: Requirements 4.1, 4.3, 4.7, 4.8**

  - [x] 6.6 Write the property test for Property 6
    - **Property 6: Network evidence is capped at 10 items**
    - Tag: `Feature: s7-eye, Property 6: Network evidence is capped at 10 items`; `numRuns >= 100`
    - **Validates: Requirements 4.2**

- [x] 7. END OF MILESTONE 1: STOP
  - Run `pnpm lint` and `pnpm test`; both must pass
  - Stop here and wait for the user before starting Milestone 2

## Milestone 2: Secrets, obfuscation and binaries

- [x] 8. Secret access detection
  - [x] 8.1 Implement `detectSecretAccess(files, now)` in `eye.ts` and call it from `scanFiles`
    - On comment-stripped JS: `.ssh`/`.aws` path segments (including `os.homedir()` joined to them), `.npmrc` reads, and the whole `process.env` enumerated or serialized (`JSON.stringify`, `Object.keys/values/entries`, `for ... in`); not single reads, destructuring or `env: { ...process.env }`
    - One `eye.secret_access` signal, `path:line` evidence per match (max 10), never any file content
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.7, 5.3, 5.7_

  - [x] 8.2 Write unit tests for secret access in `eye.test.ts`
    - `demo-snooper-lib` emits `eye.secret_access` on the line reading `fake-home/.ssh/id_rsa`, and evidence does not contain the file content
    - `.npmrc` read and an enumerated or serialized `process.env` are flagged; `process.env.NODE_ENV`, destructuring and `env: { ...process.env }` are not
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.6, 7.7_

- [x] 9. Obfuscation detection
  - [x] 9.1 Implement `detectObfuscation(files, now)` in `eye.ts` and call it from `scanFiles`
    - Pattern A: `eval(` wrapping `Buffer.from`, `atob` or `fromCharCode`
    - Pattern B: a line over `MAX_OBFUSCATED_LINE_LENGTH` characters of base64/hex with no whitespace and no `;`, `{`, `}`
    - Pattern C (after review): a quoted string of more than `MAX_OBFUSCATED_LINE_LENGTH` base64/hex characters; pattern A also covers `new Function(atob(...))`
    - One `eye.obfuscation` signal, `path:line` evidence per match (max 10)
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 5.3, 5.7_

  - [x] 9.2 Write unit tests for obfuscation in `eye.test.ts`
    - `eval(Buffer.from(x, 'base64'))` is flagged; an encoded line over 2000 characters is flagged
    - A minified file without those patterns is not flagged
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

- [x] 10. Unexpected binary detection
  - [x] 10.1 Add `magicNumber` to `FileEntry` and implement `detectUnexpectedBinary(files, now)` in `eye.ts`
    - Flag the extensions `.exe`, `.dll`, `.so`, `.dylib`, `.node` and any file with `magicNumber` of `ELF`, `PE` or `MACHO`
    - Call it from `scanFiles`; one `eye.unexpected_binary` signal with one evidence item per binary file (`value` is the path, max 10); never read `text` of binaries
    - _Requirements: 9.1, 9.2, 9.3, 5.3, 5.7_

  - [x] 10.2 Add first-bytes sniffing to `readFixtureFiles` in `eye.ts`
    - For files with an unknown extension, read only the first 4 bytes (`fs.open` + `read`) and set `magicNumber` for ELF, PE (`MZ`) and Mach-O; set `text` to `''` for them
    - Never parse or execute the file
    - _Requirements: 9.2, 9.4, 2.5, 2.6_

  - [x] 10.3 Write unit tests for unexpected binaries in `eye.test.ts`
    - A `.node` file is flagged; an extensionless file with ELF magic bytes (written to a temporary folder as bytes, never run) is flagged; a `.txt` file is not
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

- [x] 11. Write Milestone 2 property tests in `eye.property.test.ts`
  - [x] 11.1 Write the property test for Property 7
    - **Property 7: Single process.env property reads never trigger secret access**
    - Tag: `Feature: s7-eye, Property 7: Single process.env property reads never trigger secret access`; `numRuns >= 100`
    - **Validates: Requirements 7.4**

  - [x] 11.2 Write the property test for Property 8
    - **Property 8: An enumerated or serialized process.env is always flagged, common uses never are, and no secret content leaks**
    - Tag: `Feature: s7-eye, Property 8: An enumerated or serialized process.env is always flagged, common uses never are, and no secret content leaks`; `numRuns >= 100`
    - **Validates: Requirements 7.3, 7.7**

  - [x] 11.3 Write the property test for Property 9
    - **Property 9: Minified-only code is never flagged as obfuscated**
    - Tag: `Feature: s7-eye, Property 9: Minified-only code is never flagged as obfuscated`; `numRuns >= 100`
    - **Validates: Requirements 8.4**

  - [x] 11.4 Write the property test for Property 10
    - **Property 10: Encoded eval or an overlong encoded line always triggers obfuscation**
    - Tag: `Feature: s7-eye, Property 10: Encoded eval or an overlong encoded line always triggers obfuscation`; `numRuns >= 100`
    - **Validates: Requirements 8.1, 8.2**

  - [x] 11.5 Write the property test for Property 11
    - **Property 11: Binary files are flagged by extension or magic number, evidence capped at 10**
    - Tag: `Feature: s7-eye, Property 11: Binary files are flagged by extension or magic number, evidence capped at 10`; `numRuns >= 100`
    - **Validates: Requirements 9.1, 9.2, 9.3**

- [x] 12. END OF MILESTONE 2: STOP
  - Run `pnpm lint` and `pnpm test`; both must pass
  - Stop here and wait for the user before starting Milestone 3

## Milestone 3: Online npm archive reading (in memory)

New code goes in `packages/core/src/providers/eye-archive.ts` (helper module of the Eye). Nothing is ever written to disk, and no archive content is installed, executed or imported.

- [x] 13. Safe entry paths
  - [x] 13.1 Implement `isSafeEntryPath(name)` in `eye-archive.ts`
    - Return false for any path containing a `..` segment, starting with `/`, containing a backslash drive or root form, containing a NUL byte, or empty
    - _Requirements: 10.6_

  - [x] 13.2 Write unit tests for `isSafeEntryPath` in `packages/core/test/eye.archive.test.ts`
    - `package/index.js` is safe; `../x`, `a/../../x`, `/etc/passwd` and empty names are rejected
    - _Requirements: 10.6_

  - [x] 13.3 Write the property test for `isSafeEntryPath` in `packages/core/test/eye.archive.property.test.ts`
    - **Property 12: isSafeEntryPath rejects every path with a `..` segment, a leading `/`, a NUL byte or an empty name**
    - Tag: `Feature: s7-eye, Property 12: isSafeEntryPath rejects every path with a .. segment, a leading /, a NUL byte or an empty name`; `numRuns >= 100`
    - **Validates: Requirements 10.6**

- [x] 14. In-memory tar reader
  - [x] 14.1 Create the test helper `packages/core/test/helpers/fakeTar.ts`
    - Build tar bytes in memory (512-byte headers, size, padding) and gzip them with `node:zlib`; no file is written
    - _Requirements: 10.5, 10.7_

  - [x] 14.2 Implement `readTarEntries(tarBytes)` in `eye-archive.ts`
    - Name = ustar `prefix` + "/" + `name`; regular files only (skip links, symlinks, devices); an unreadable, negative or non-octal size stops the read as malformed and keeps the partial result; the reader always moves forward (see design.md, Milestone 3)
    - Hand-written reader over 512-byte headers (name, size, type); regular files only; skip entries failing `isSafeEntryPath`
    - Enforce `MAX_DECOMPRESSED_BYTES` and `MAX_ARCHIVE_ENTRIES`; on a cap breach return `[]`; on a malformed or truncated tar return the entries read before the error
    - _Requirements: 10.5, 10.6, 10.7, 10.11, 10.12, 10.13_

  - [x] 14.3 Implement `gunzipInMemory(bytes)` in `eye-archive.ts`
    - Use `zlib.gunzipSync` with `maxOutputLength: MAX_DECOMPRESSED_BYTES`; return `[]`-equivalent (undefined) on overflow or bad gzip, never throw
    - _Requirements: 10.5, 10.7, 10.12_

  - [x] 14.4 Write unit tests for the tar reader in `eye.archive.test.ts`
    - Fake archive with normal entries is read; entries with `..` or `/` paths are skipped
    - Entry count over cap returns `[]`; decompressed size over cap returns `[]`; truncated tar returns earlier entries; bad gzip returns nothing without throwing
    - _Requirements: 10.5, 10.6, 10.7, 10.12, 10.13_

- [x] 15. Online download and wiring
  - [x] 15.1 Implement `downloadArchive(ref, ctx, fetchImpl)` in `eye-archive.ts`
    - Accept only an `https://` tarball URL on `registry.npmjs.org`, otherwise return `undefined`; `redirect: 'manual'`, never follow a redirect to another host (see design.md, Milestone 3)
    - `fetchImpl` defaults to `globalThis.fetch` so tests can inject a fake
    - Resolve the tarball URL from registry metadata, send an identifiable `User-Agent`, use an `AbortController` bound to `ctx.timeoutMs`, count bytes and abort over `MAX_ARCHIVE_BYTES`
    - Return `undefined` on timeout, oversize or any error; reuse an existing registry response cache helper if `packages/core` has one
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.9, 10.10_

  - [x] 15.2 Implement `readArchiveFiles(ref, ctx, fetchImpl)` in `eye-archive.ts`
    - Strip the top folder shared by every entry (usually `package/`, sometimes another name such as `node/`) before `scanFiles`
    - `pypi` returns `[]`; npm runs download, gunzip and tar read, then turns entries into `FileEntry[]` (text for known text extensions, first 4 bytes sniffed for the rest)
    - Never throws
    - _Requirements: 10.1, 10.5, 10.7, 10.9, 10.14, 9.4_

  - [x] 15.3 Wire the online branch of `eyeProvider.collect` in `eye.ts`
    - When `ctx.offline` is false, call `readArchiveFiles` then `scanFiles`; keep the try/catch
    - _Requirements: 10.1, 10.14, 6.1_

  - [x] 15.4 Write download and wiring tests in `eye.archive.test.ts`
    - Use an injected fake `fetch` and in-memory archives only
    - Checks: `User-Agent` header present; oversized body returns `[]`; slow response aborted by `ctx.timeoutMs` returns `[]`; `pypi` online returns `[]`; a fake archive containing a possessed-style `package.json` and script yields `eye.install_script` and `eye.network`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.14_

- [x] 16. Hostile archive property
  - [x] 16.1 Write the property test for Property 13 in `eye.archive.property.test.ts`
    - Generate random bytes, truncated gzip, and crafted tars with hostile names and sizes; run `readArchiveFiles` and `collect` with an injected fake `fetch`
    - Assert no throw, and record calls to `node:fs` and `node:fs/promises` write functions (via `vi.mock`) to assert zero writes
    - **Property 13: A malformed or hostile archive never crashes the Eye and never writes to disk (team invariant I7)**
    - Tag: `Feature: s7-eye, Property 13: Malformed or hostile archives are harmless (team invariant I7)`; `numRuns >= 100`
    - **Validates: Requirements 10.5, 10.6, 10.7, 10.8**

- [x] 17. END OF MILESTONE 3: STOP
  - Run `pnpm lint` and `pnpm test`; both must pass
  - Stop here; the Eye is complete

## Notes

- All tasks are required; none is optional.
- Each task references requirement numbers from requirements.md and property numbers from design.md.
- Properties 1 to 13 all follow the numbering of design.md. Property 13 is the team invariant I7 (Requirement 10.8).
- Milestone 3 helpers live in `eye-archive.ts` instead of `eye.ts` to keep `eye.ts` small. design.md does not fix a file for them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["1.4"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2"] },
    { "id": 7, "tasks": ["4.1"] },
    { "id": 8, "tasks": ["4.2"] },
    { "id": 9, "tasks": ["4.3"] },
    { "id": 10, "tasks": ["4.4"] },
    { "id": 11, "tasks": ["4.5"] },
    { "id": 12, "tasks": ["5.1"] },
    { "id": 13, "tasks": ["5.2"] },
    { "id": 14, "tasks": ["5.3"] },
    { "id": 15, "tasks": ["6.1"] },
    { "id": 16, "tasks": ["6.2"] },
    { "id": 17, "tasks": ["6.3"] },
    { "id": 18, "tasks": ["6.4"] },
    { "id": 19, "tasks": ["6.5"] },
    { "id": 20, "tasks": ["6.6"] },
    { "id": 21, "tasks": ["7"] },
    { "id": 22, "tasks": ["8.1"] },
    { "id": 23, "tasks": ["8.2"] },
    { "id": 24, "tasks": ["9.1"] },
    { "id": 25, "tasks": ["9.2"] },
    { "id": 26, "tasks": ["10.1"] },
    { "id": 27, "tasks": ["10.2"] },
    { "id": 28, "tasks": ["10.3"] },
    { "id": 29, "tasks": ["11.1"] },
    { "id": 30, "tasks": ["11.2"] },
    { "id": 31, "tasks": ["11.3"] },
    { "id": 32, "tasks": ["11.4"] },
    { "id": 33, "tasks": ["11.5"] },
    { "id": 34, "tasks": ["12"] },
    { "id": 35, "tasks": ["13.1", "14.1"] },
    { "id": 36, "tasks": ["13.2", "13.3"] },
    { "id": 37, "tasks": ["14.2"] },
    { "id": 38, "tasks": ["14.3"] },
    { "id": 39, "tasks": ["14.4"] },
    { "id": 40, "tasks": ["15.1"] },
    { "id": 41, "tasks": ["15.2"] },
    { "id": 42, "tasks": ["15.3"] },
    { "id": 43, "tasks": ["15.4"] },
    { "id": 44, "tasks": ["16.1"] },
    { "id": 45, "tasks": ["17"] }
  ]
}
```
