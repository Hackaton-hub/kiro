# Judge rules (policy 0.3.0)

Source: team contract v1.0.0, section 4, plus two additions marked "(addition)",
to be approved by the three members in the S3 pull request.

## Rule order
The first rule that matches decides the action and the diagnosis.

| # | Condition | Action | Diagnosis | Headline (max 80 chars) |
|---|---|---|---|---|
| 1 | `registry.not_found` | BLOCK | GHOST | Ghost detected: this package does not exist on {ecosystem}. |
| 2 | `osv.malware` | BLOCK | CURSED | Cursed: this package version is known malware. |
| 3 | `eye.secret_access`, or `eye.install_script` + `eye.network` | BLOCK | POSSESSED | With `eye.secret_access`: Possessed: this package reads your private keys or secrets. Otherwise: Possessed: this package runs code the moment you install it. |
| 4 | `clock.born_after_cutoff` + at least one of `registry.young`, `grimoire.known_ghost`, `ledger.absent_then_published` | BLOCK | POSSESSED | Possessed: this name was taken after AI models learned it. |
| 5 | `net.unreachable` from organ `registry` | REVIEW | FOG | Could not verify this package: the registry is unreachable. |
| 6 | `grimoire.known_ghost` or `ledger.absent_then_published` | REVIEW | POSSESSED | Suspicious: AI models invent this name. Check it first. |
| 7 | `medium.incoherent` + at least one other unfavourable signal | REVIEW | POSSESSED | Suspicious: this package does not do what was asked. |
| 8 | `osv.vulnerability` | REVIEW | CURSED | Cursed: this package version has known vulnerabilities. |
| 9 | `name.lookalike`, or at least two `weak` signals | REVIEW | POSSESSED | Suspicious: check this package before installing it. |
| 9b | (addition) any `decisive` signal, or `eye.obfuscation`, `eye.unexpected_binary`, `registry.version_missing` | REVIEW | POSSESSED | Suspicious: check this package before installing it. |
| 10 | otherwise | ALLOW | LIVING | No problem found: safe to install. |

`eye.network` alone does not trigger rule 9b: many healthy libraries (HTTP clients,
servers) contain network code.

## Reasons
1 to 3 short lines. First the summaries of the signals that made the deciding rule
match, then the other unfavourable signals by strength (decisive, strong, weak),
in provider order. An ALLOW verdict has no reason.

## Suggestion ("Did you mean")
- Read from an Evidence item labelled `suggested alternative` (convention of the
  Medium, also used by the `name` organ).
- Priority: `name`, then `medium`.
- Only set when the suggested name differs from `package.normalizedName`.

## Seams (Frankenstein stitches)
One seam per organ that emitted at least one signal, in provider order, no duplicates.

| Organ | Worlds |
|---|---|
| registry | AI agent commands · package registries |
| osv | package metadata · vulnerability databases |
| name | LLM hallucinations · real package names |
| grimoire | LLM hallucinations · package registries |
| ledger | past observations · today's registry |
| clock | model training cutoffs · package publication dates |
| medium | probabilistic judgement · deterministic facts |
| eye | static code analysis · package install scripts |

## Allowlist (after the Judge)
`check()` applies `.phantom/allowlist.json` after the Judge. The Judge rules above
do not change. The file is an array of `{ "ecosystem", "name", "reason" }`.

- Match: same ecosystem and `normalize(ecosystem, name)` equal on both sides.
- A matching package whose verdict is REVIEW or BLOCK becomes ALLOW / LIVING, with
  the single reason `allowlisted: <reason>` and no suggestion. Its signals stay in
  the verdict, so the autopsy still shows them. An ALLOW verdict is left as is.
- Never overridden: `registry.not_found` (a ghost), `osv.malware` (known malware)
  and `net.unreachable` (a check that could not be done is never ALLOW). The verdict
  stays as the Judge made it.
- The file is read from the repository root, resolved from the source file and not
  from the working directory. A missing or invalid file is an empty list; an entry
  with a bad ecosystem, an empty name or an empty reason is ignored.
- Invariant (property test): the allowlist never turns a verdict with one of the
  three signals above into ALLOW, and never turns an ALLOW into anything else.

## Invariants (property-based tests)
- I1 Monotonicity: adding an unfavourable signal never makes the action more
  favourable (ALLOW > REVIEW > BLOCK).
- I2 Fog: a registry `net.unreachable` never gives ALLOW.
- I3 Medium under control: `medium.incoherent` alone never creates a BLOCK, and
  never turns REVIEW or BLOCK into ALLOW.
- I4 Honest suggestion: the suggestion differs from the blocked name.
- I8 Reasons: every non-ALLOW verdict has at least one reason.
- (addition) A `decisive` signal never gives ALLOW.
- Demo: the computed verdicts for the 4 demo packages written by Ange keep the same
  action and diagnosis.

## The `name` organ
- `name.lookalike` (strong) when:
  - the hash `sha256(ecosystem + ":" + normalizedName)` is in
    `data/known-confusions.json`, whose value is the real package; or
  - the name is at edit distance 1 or 2 from a package in
    `data/popular-<ecosystem>.json` and is not itself in that list.
- Evidence: the matched package, with the label `suggested alternative`.
- No ghost name is stored in plain text.