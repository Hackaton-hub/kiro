# Requirements Document

## Introduction

The Eye inspects the files of a package by static analysis and reports risky install-time behavior. It is the `eyeProvider` in `packages/core/src/providers/eye.ts`. It implements `SignalProvider.collect(ref, ctx)` from the frozen contract in `packages/core/src/types.ts` and emits only `eye.*` signals. The Judge decides the verdict. The Eye never decides.

Delivery is phased:

- Milestone 1: three harmless fixture packages, offline detection of `eye.install_script` and `eye.network`, and a fast-check property test.
- Milestone 2: `eye.secret_access`, `eye.obfuscation`, `eye.unexpected_binary`.
- Milestone 3: online mode with safe in-memory archive reading (npm only).

No new `SignalId` is added and `types.ts` is not modified.

## Glossary

- **Eye**: The `eyeProvider` exported from `packages/core/src/providers/eye.ts`.
- **Package_Files**: The text files of one analysed package, read from a fixture folder (offline) or from an archive (online).
- **Fixture_Package**: An uncompressed folder at `demo/fixtures/eye/<name>/`.
- **Install_Script**: A `preinstall`, `install` or `postinstall` entry in the `scripts` field of `package.json`.
- **Network_Access**: Use of the modules `http`, `https`, `net` or `dns`, a call to `fetch`, or a literal `http://` or `https://` URL passed to `new URL`; a URL passed to a non-network call such as `console.log` is not Network_Access. The Eye ignores JavaScript comments when looking for Network_Access.
- **Secret_Access**: A read of a path that contains a ".ssh" or ".aws" directory segment (for example "~/.ssh", `os.homedir()` joined to ".ssh", "./fake-home/.ssh/id_rsa"), a read of `.npmrc`, or the whole `process.env` object being enumerated or serialized (`JSON.stringify(process.env)`, `Object.keys/values/entries(process.env)`, `for ... in process.env`). Single property reads, destructuring (`const { HOME } = process.env`) and passing the environment to a child process (`env: { ...process.env }`) are common in healthy packages and are not Secret_Access.
- **Evidence_Location**: An Evidence item whose `value` is `<relative file path>:<line>` (for example `scripts/postinstall.js:7`), whose `source` is the file path, and whose `observedAt` is `ctx.now` in ISO 8601.
- **Judge**: `packages/core/src/judge.ts`, the only component that turns signals into a verdict.
- **Archive**: The registry package tarball downloaded in online mode.
- **Fixtures_Dir**: `ctx.fixturesDir`.

## Requirements

### Requirement 1: Harmless fixture packages (Milestone 1)

**User Story:** As a developer, I want three harmless fake packages, so that the Eye can be tested and demoed without real malware.

#### Acceptance Criteria

1. THE Fixture_Package `demo-healthy-lib` SHALL contain no Install_Script and no Network_Access.
2. THE Fixture_Package `demo-possessed-lib` SHALL declare `"postinstall": "node scripts/postinstall.js"` in `package.json`.
3. THE file `demo-possessed-lib/scripts/postinstall.js` SHALL only write a marker file and make one network call to `http://phantom-demo.invalid/` on line 7.
4. THE Fixture_Package `demo-snooper-lib` SHALL read the file `./fake-home/.ssh/id_rsa` shipped inside the package.
5. THE file `demo-snooper-lib/fake-home/.ssh/id_rsa` SHALL contain exactly `Not a real key. Phantom Imports demo.`.
6. THE three Fixture_Packages SHALL be stored under `demo/fixtures/eye/` and SHALL contain no real malware and no content resembling a real key.
7. THE `pnpm-workspace.yaml` file SHALL NOT include `demo/fixtures/eye/**`.

### Requirement 2: Offline reading of fixtures (Milestone 1)

**User Story:** As a developer, I want the Eye to work with no network, so that tests and demo mode are reproducible.

#### Acceptance Criteria

1. WHILE `ctx.offline` is true, THE Eye SHALL read Package_Files from `<Fixtures_Dir>/eye/<ref.normalizedName>/`.
2. WHILE `ctx.offline` is true, THE Eye SHALL make no outgoing network call.
3. IF `ctx.offline` is true and `ctx.fixturesDir` is undefined, THEN THE Eye SHALL return an empty list.
4. IF `ctx.offline` is true and the folder `<Fixtures_Dir>/eye/<ref.normalizedName>/` does not exist, THEN THE Eye SHALL return an empty list.
5. THE Eye SHALL read Package_Files as text only.
6. THE Eye SHALL NOT execute, import, require or install any Package_Files content.

### Requirement 3: Install script detection (Milestone 1)

**User Story:** As a developer, I want install-time scripts flagged, so that I know code runs when the package is installed.

#### Acceptance Criteria

1. WHEN `package.json` declares a `preinstall`, `install` or `postinstall` script, THE Eye SHALL emit one `eye.install_script` signal with organ `eye`.
2. THE `eye.install_script` signal SHALL carry an Evidence item with an Evidence_Location pointing to the script line in `package.json`.
3. THE `eye.install_script` signal SHALL carry the script command in an Evidence item labelled `script`.
4. WHEN `package.json` declares no Install_Script, THE Eye SHALL NOT emit `eye.install_script`.
5. IF `package.json` is missing or is not valid JSON, THEN THE Eye SHALL NOT emit `eye.install_script` and SHALL continue the analysis of the other files.

### Requirement 4: Network access detection (Milestone 1)

**User Story:** As a developer, I want network calls in package code flagged, so that I can see where the package talks to the outside.

#### Acceptance Criteria

1. WHEN a JavaScript file contains Network_Access, THE Eye SHALL emit one `eye.network` signal with organ `eye`.
2. THE `eye.network` signal SHALL carry one Evidence item with an Evidence_Location for each Network_Access found, up to 10 items.
3. WHEN no JavaScript file contains Network_Access, THE Eye SHALL NOT emit `eye.network`.
4. THE Eye SHALL analyse files with the extensions `.js`, `.cjs` and `.mjs`.
5. FOR the Fixture_Package `demo-possessed-lib`, THE Eye SHALL emit `eye.install_script` and `eye.network`, with the `eye.network` Evidence_Location equal to `scripts/postinstall.js:7`.
6. FOR the Fixture_Package `demo-healthy-lib`, THE Eye SHALL return an empty list.
7. WHEN a URL appears only inside a JavaScript comment, THE Eye SHALL NOT emit `eye.network`.
8. THE Eye SHALL ignore JavaScript comments when looking for Network_Access.

### Requirement 5: Signal quality (Milestone 1)

**User Story:** As a Judge maintainer, I want every Eye signal to be well-formed and traceable, so that the Judge and the autopsy page can rely on it.

#### Acceptance Criteria

1. THE Eye SHALL emit only the signal IDs `eye.install_script`, `eye.network`, `eye.secret_access`, `eye.obfuscation` and `eye.unexpected_binary`.
2. THE Eye SHALL set the organ of every signal to `eye`.
3. THE Eye SHALL attach at least one Evidence item to every signal.
4. THE Eye SHALL set `observedAt` of every Evidence item to `ctx.now` in ISO 8601.
5. THE Eye SHALL write each `summary` as one plain English sentence.
6. THE Eye SHALL emit no signal that is favourable to the package.
7. THE Eye SHALL set the strength of every signal as defined in the design document of this spec.

### Requirement 6: Never throw (Milestone 1)

**User Story:** As a Judge maintainer, I want the Eye to never crash the check, so that one bad package cannot stop a verdict.

#### Acceptance Criteria

1. IF an error occurs while reading or analysing Package_Files, THEN THE Eye SHALL return the signals found so far, or an empty list when none exist.
2. IF a file cannot be read as text, THEN THE Eye SHALL skip that file and continue.
3. WHEN `ctx.timeoutMs` elapses before the analysis ends, THE Eye SHALL stop the analysis and return the signals found so far.
4. THE Eye SHALL take its time limit only from `ctx.timeoutMs`.
5. FOR ALL generated file trees, THE Eye SHALL return without throwing and every returned signal SHALL have at least one Evidence item (property test with fast-check).

### Requirement 7: Secret access detection (Milestone 2)

**User Story:** As a developer, I want secret reads flagged, so that I know when a package goes after keys or tokens.

#### Acceptance Criteria

1. WHEN a JavaScript file reads a path that contains a ".ssh" or ".aws" directory segment (for example "~/.ssh", `os.homedir()` joined to ".ssh", or "./fake-home/.ssh/id_rsa"), THE Eye SHALL emit one `eye.secret_access` signal.
2. WHEN a JavaScript file reads a `.npmrc` file, THE Eye SHALL emit one `eye.secret_access` signal.
3. WHEN a JavaScript file enumerates or serializes the whole `process.env` object (`JSON.stringify(process.env)`, `Object.keys`, `Object.values`, `Object.entries` or `Object.getOwnPropertyNames` on it, or `for ... in process.env`), THE Eye SHALL emit one `eye.secret_access` signal.
4. WHEN a JavaScript file only reads single properties of `process.env`, destructures it, or passes it to a child process, THE Eye SHALL NOT emit `eye.secret_access` for that file. (Review: `eye.secret_access` is decisive, so these common healthy uses must not block a package.)
5. THE `eye.secret_access` signal SHALL carry an Evidence_Location for each match, up to 10 items.
6. FOR the Fixture_Package `demo-snooper-lib`, THE Eye SHALL emit `eye.secret_access` with an Evidence_Location on the line that reads `fake-home/.ssh/id_rsa`.
7. THE Eye SHALL NOT include the content of any secret file in the Evidence.

### Requirement 8: Obfuscation detection (Milestone 2)

**User Story:** As a developer, I want hidden code flagged, so that I can review code that hides what it does.

#### Acceptance Criteria

1. WHEN a JavaScript file decodes a string and evaluates it (for example `eval(Buffer.from(..., 'base64'))` or `new Function(atob(...))`), THE Eye SHALL emit one `eye.obfuscation` signal.
2. WHEN a JavaScript file contains a line longer than 2000 characters of encoded text, or a quoted string of more than 2000 base64 or hex characters, THE Eye SHALL emit one `eye.obfuscation` signal. A data URI (`data:...;base64,...`) does not count.
3. THE `eye.obfuscation` signal SHALL carry an Evidence_Location for each match, up to 10 items.
4. WHEN a JavaScript file is only minified and contains none of the patterns above, THE Eye SHALL NOT emit `eye.obfuscation`.

### Requirement 9: Unexpected binary detection (Milestone 2)

**User Story:** As a developer, I want binaries flagged, so that I know when a package ships compiled code that I cannot read.

#### Acceptance Criteria

1. WHEN Package_Files contain a file with the extension `.exe`, `.dll`, `.so`, `.dylib` or `.node`, THE Eye SHALL emit one `eye.unexpected_binary` signal.
2. WHEN a file has no listed extension but starts with an ELF, PE or Mach-O magic number, THE Eye SHALL emit one `eye.unexpected_binary` signal.
3. THE `eye.unexpected_binary` signal SHALL carry one Evidence item per binary file, up to 10 items, with `value` set to the file path.
4. THE Eye SHALL inspect only the first bytes of a binary file and SHALL NOT parse or execute it.

### Requirement 10: Online archive analysis (Milestone 3)

**User Story:** As a developer, I want the Eye to analyse real registry packages, so that live checks are possible.

#### Acceptance Criteria

1. WHILE `ctx.offline` is false and `ref.ecosystem` is "npm", THE Eye SHALL download the Archive of the package from the npm registry.
2. THE Eye SHALL send an identifiable User-Agent with every download.
3. IF the Archive exceeds the maximum size, THEN THE Eye SHALL abort the download and return an empty list.
4. IF the download exceeds `ctx.timeoutMs`, THEN THE Eye SHALL abort the download and return an empty list.
5. THE Eye SHALL decompress the Archive in memory and SHALL NOT write any Archive entry to disk.
6. IF an Archive entry path contains `..` or starts with `/`, THEN THE Eye SHALL skip that entry.
7. IF the Archive is malformed, THEN THE Eye SHALL return the signals found before the error, or an empty list when none exist.
8. FOR ALL malformed or hostile Archives, THE Eye SHALL NOT crash and SHALL write no file outside the temporary directory (property I7).
9. THE Eye SHALL NOT install, execute or import any Archive content.
10. THE maximum Archive size SHALL be a named constant in `packages/core`, not a literal in the download code.
11. THE maximum decompressed size and the maximum number of entries SHALL each be a named constant in `packages/core`, not a literal in the code.
12. IF the decompressed size exceeds its maximum, THEN THE Eye SHALL stop decompressing and return an empty list.
13. IF the entry count exceeds its maximum, THEN THE Eye SHALL stop decompressing and return an empty list.
14. WHILE `ctx.offline` is false and `ref.ecosystem` is "pypi", THE Eye SHALL return an empty list (Milestone 3 covers npm only).

### Requirement 11: Scope limits

**User Story:** As a maintainer, I want the Eye bounded, so that the contract and the one-engine rule stay intact.

#### Acceptance Criteria

1. THE Eye SHALL NOT modify `packages/core/src/types.ts`.
2. THE Eye SHALL define no new `SignalId`.
3. THE Eye SHALL NOT compute an action or a diagnosis.
4. THE Eye SHALL be the only provider that emits `eye.*` signals.

## Open questions

1. **Empty list is ambiguous.** The provider rules say a provider returns an empty list on error or timeout. The security steering says a check that cannot be done never gives ALLOW. For the Eye, `[]` can mean "clean package" or "analysis failed". How should the Judge tell these apart?
2. **Who decides?** Should the Judge treat a missing Eye result as FOG by default, or only when another signal (for example `net.unreachable`) is present? Who owns that rule: Judge owner or Eye owner?
3. **Is a contract change needed?** The Eye has no signal ID for "analysis failed", and adding one would change `types.ts` (a `contract` PR approved by the two other members). Is there an option that needs no change, for example the Judge using `ctx.offline` and the Archive availability, or the registry provider's signals?
4. **Offline with no fixture.** When `ctx.offline` is true and no fixture folder exists for the package, the Eye returns `[]`. Should the Judge read this as "clean" or "not analysed"?
5. **Strength values.** Which strength (weak, strong, decisive) goes with each signal? The Judge rule 3 blocks on `eye.secret_access`, or on `eye.install_script` plus `eye.network`. The mapping must be agreed with the Judge owner.
6. **Maximum Archive size and evidence caps.** The values (size limit, 10 evidence items, 2000-character line) are proposals. Who confirms them?
