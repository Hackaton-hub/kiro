# Parser Shell Redirections Bugfix Design

## Overview

`parseInstallCommand` in `packages/core/src/parser.ts` reads shell redirections as package names. `pnpm install --frozen-lockfile 2>&1` yields the package `2>&1`, which does not exist on the registry, so the phantom-gate hook blocks a safe command. The same defect affects `>`, `>>`, `<`, `N>`, `&>`, `N>&M`, `N<&M`, `*>`, `*>>`, `>|`, `N>|`, the redirection targets, and the lone `&` command separator. The `>|` case is also a bypass: `npm i >| out.log evil` is read today as a pipe, so `out.log evil` becomes a second command and the package `evil` is never checked (1.9).

The fix stays inside `packages/core/src/parser.ts`. It has three parts:

1. `splitSegments` treats an unquoted `&` as a separator, except inside `&&` and inside the redirections `>&`, `<&` and `&>`. It also stops treating a `|` as a pipe when that `|` directly follows an unquoted `>` (the `>|` and `N>|` redirections). A backslash-escaped `&` is literal text.
2. A new function `tokenizeRaw` returns the whitespace-split tokens with their quotes still attached. `tokenize` becomes `tokenizeRaw(segment).map(stripOuterQuotes)`, so its signature and output do not change.
3. A new function `stripRedirections` removes redirection words from the raw tokens. It runs inside `parseSegment` before `skipSegmentPrefix` and `matchInstallCommand`. Because quotes are still present, a word that starts with a quote is never a redirection.

Security rationale (explicit, drives every rule below): the two error directions are not symmetric.

- A parser that ignores too little reports a bogus package. The gate then blocks or asks for review. That is a false alarm, and it fails closed.
- A parser that ignores one word too many drops a real package from the result. That package is installed without any check. That is a bypass.

So the rules are tight. A word is a redirection only if it starts with an unquoted operator from a closed list. The next word is swallowed only when the operator word is nothing but the operator. A complete descriptor duplication never swallows anything. Removal happens before the install command is recognized, so a redirection placed before or inside the command (`2>&1 npm i x`, `> log npm i x`, `npm 2>&1 install x`) cannot hide the install from the hook.

Signatures kept: `splitSegments(command: string): string[]`, `tokenize(segment: string): string[]`, `skipSegmentPrefix`, `matchInstallCommand`, `classifyToken`, `splitNameAndVersion`, `buildRef`, `parseInstallCommand`. No deviation was needed. Two new exported helpers are added (`tokenizeRaw`, `stripRedirections`), following the file's existing convention of exporting helpers for unit tests.

Why `tokenize` cannot carry the decision: it strips quotes, so `>out` and `">out"` both become `>out`. The decision must be taken on the raw token. Changing the return type of `tokenize` would break its tests and the `match` helper in `parser.test.ts`, so a second function is added and `tokenize` is expressed through it (one quote scanner, no duplicated state machine).

## Glossary

- **Bug_Condition (C)**: An unquoted redirection operator starts a word that is not glued to a package name, or an unquoted, unescaped `&` that is neither part of `&&` nor of a redirection appears in the command, or an unescaped `|` forms a clobber redirection `>|` with the unquoted, unescaped `>` before it.
- **Property (P)**: Redirection words and their targets never appear as packages, real packages are still returned, `&` separates commands, and a descriptor duplication ignores only itself.
- **Preservation**: Behavior for inputs outside C stays identical to the current parser.
- **Raw token**: A whitespace-delimited token with its quotes still attached (`>"my log.txt"`, `">out"`).
- **Redirection word**: A raw token whose first characters (before any quote) match `REDIRECTION_OPERATOR`.
- **Standalone operator**: A redirection word with nothing after the operator (`>`, `2>>`, `&>`, `>&`, `2>&`, `*>&`, `*>`, `>|`, `2>|`). Its target is the next word.
- **Glued redirection**: A redirection word with text after the operator (`>out.log`, `2>/dev/null`, `>"my log.txt"`, `>|out.log`). It is its own target.
- **Descriptor duplication**: Operators `N>&M`, `>&M`, `*>&M`, `N<&M`, `N<&-` written as one word (`2>&1`, `>&2`, `*>&1`, `3<&0`, `0<&-`). It is a glued redirection whose remainder is a descriptor, so it ignores only itself. The same operators written alone (`2>&`, `>&`, `*>&`, `<&`) are standalone and swallow their target.
- **Clobber redirection**: `>|` and `N>|`. The `|` is part of the operator, not a pipe. The `>` must be unquoted: a quoted `>` (`">"|`) is not a clobber and its `|` stays a pipe. The `>` may be glued to a word (`lodash>|out.log`).
- **splitSegments**: Splits a command into segments on `&&`, `||`, `;`, `|` outside quotes. Gains the lone `&`, and no longer splits on a `|` that is part of `>|`.
- **tokenize**: Whitespace split plus quote stripping. Unchanged.
- **tokenizeRaw** (new): Whitespace split, quotes kept.
- **stripRedirections** (new): Removes redirection words and standalone targets from raw tokens.
- **parseSegment**: Private function that tokenizes one segment, matches the install command and builds the refs.

## Bug Details

### Bug Condition

The bug manifests in two places. In `tokenize`, quotes are stripped and no step recognizes operators, so `parseSegment` passes `2>&1`, `>`, `out.log` to `classifyToken`. That function only rejects options, value options and non-registry specs, so every other word is a `package`. In `splitSegments`, a lone `&` is ordinary text and stays inside the segment, and a `|` right after `>` is read as a pipe (1.9).

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X of type string (a shell command)
  OUTPUT: boolean

  RETURN ( EXISTS raw token w IN tokenizeRaw(segment) FOR ANY segment IN splitSegments(X)
             WHERE REDIRECTION_OPERATOR matches the start of w
               AND NOT isGluedToPackageName(w) )
         OR ( EXISTS character c IN X WHERE
                c = "&" AND c is outside quotes
                AND NOT isEscaped(c)             // odd number of backslashes directly before c (3.8)
                AND NOT isPartOfAndAnd(c)
                AND NOT isPartOfRedirection(c) )   // >&  <&  &>  &>>; the > or < before c must itself be unescaped, so "\>&" and "\\&" are in C
         OR ( EXISTS character p IN X WHERE
                p = "|" AND p is outside quotes
                AND immediatelyFollowsClobberGreaterThan(p) )   // >|  N>|
END FUNCTION

FUNCTION immediatelyFollowsClobberGreaterThan(p)
  // same predicate as isClobberPipe in splitSegments, so C and the fix cannot drift apart
  g := character before p
  // a quoted ">" is never a clobber: in `">"|` the character before p is the closing quote, not ">"
  RETURN g = ">" AND g is outside quotes
         AND NOT isEscaped(g)
         AND character before g NOT IN [">", "&", "<"]   // >>|  >&|  <>| keep the old path
END FUNCTION
```

"Outside quotes" and "escaped" follow the scanner of `splitSegments` exactly: a quote opens and closes on the same quote character and a backslash does not escape a quote. `isEscaped(c)` is true when an odd number of backslashes directly precedes `c` (`\&` is escaped, `\\&` is not). `isPartOfAndAnd` pairs `&&` greedily from left to right, as the splitter does.

`isGluedToPackageName` is the accepted limitation 4.1 (`lodash>out.log`): the word starts with the package name, so it does not start with an operator and is never matched. The bug condition therefore needs no extra code for it.

### Examples

Current behavior is shown first; the fixed behavior follows each arrow.

- `pnpm install --frozen-lockfile 2>&1` returns `2>&1`. Fixed: `[]`.
- `npm install lodash 2>&1` returns `lodash`, `2>&1`. Fixed: `lodash`.
- `npm i lodash > out.log` returns `lodash`, `>`, `out.log`. Fixed: `lodash`.
- `npm i lodash >out.log 2> err.log` returns `>out.log`, `2>`, `err.log`. Fixed: `lodash`.
- `npm i lodash & echo done` and `npm i lodash&echo done` read `&`, `echo`, `done` or the glued word as packages. Fixed: two segments, one package `lodash`.
- `npm i > out.log lodash` returns `>`, `out.log`, `lodash`. Fixed: `lodash`.
- `npm i 2>&1 lodash` must return `lodash`. The descriptor duplication ignores only itself (2.8).
- `npm i >| out.log evil` returns `>` today (the `|` splits the command, so `out.log evil` is a second command and `evil` is hidden). Fixed: `evil` (1.9, 2.2, 2.5).
- `npm i >|out.log evil` and `npm i 2>| out.log evil` behave the same. Fixed: `evil`.
- `npm i 2>& 1 evil` returns `2>&`, `1`, `evil` today. Fixed: `evil` (standalone `2>&` swallows its target `1`, 2.2).
- `npm i 3<&0 lodash` returns `3<&0`, `lodash` today. Fixed: `lodash` (2.8).
- `npm i lodash >` (operator without target) returns `lodash` and does not throw (2.7).
- `2>&1 npm i x`, `> log npm i x`, `npm 2>&1 install x` must all be recognized as `npm i x` (bypass check).
- Edge, unchanged: `pip install requests>=2.0` returns `requests` with version `>=2.0` (3.1).
- `echo \>& npm i evil` returns no package today (one segment starting with `echo`). Fixed: `evil`. The `>` is escaped, so the `&` is not part of a redirection and is a separator (3.8, 2.5). This is in C, not a preservation case.
- `npm i \\& evil` (two backslashes) returns `\\&` and `evil` today (one segment). Fixed: an even number of backslashes does not escape the `&`, so `splitSegments` returns `npm i \\` and `evil`. The packages are `\\` only. `evil` is a separate command, as in a real shell (2.5).
- `npm i lodash>|out.log` reads only `lodash>` today. Fixed: the `|` follows an unquoted `>`, so it is not a pipe and the result is the single glued word `lodash>|out.log` (fail-closed, nothing hidden) (1.9, 2.5).
- `npm i lodash>| evil` reads only `lodash>` today and `evil` is hidden. Fixed: `lodash>|` and `evil` (1.9, 2.5).
- Edge, unchanged (3.3, 3.4): `npm i lodash ">"| npm i evil` returns `lodash`, `>`, `evil`, before and after. The `>` is quoted, so it is not a clobber, and the `|` is a separator.
- Edge, unchanged (3.8): `npm i \& evil` returns `\&` and `evil`. The escaped `&` is not a separator.
- Edge, unchanged (3.8): `echo \>| npm i evil` still splits at the `|`, so the install is analyzed. `echo >>| npm i evil` does the same.
- Edge, accepted: `npm i lodash>out.log` still returns the word `lodash>out.log` as a package name (4.1).

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- A version specifier glued to a package name (`requests>=2.0`, `<`, `<=`, `~=`, `!=`, extras) is parsed as today (3.1).
- A word beginning with a quote is a plain word (`">out"`, `">"=1`) (3.2).
- `&` or `>` inside quotes is literal text (3.3). A `|` after a quoted `>` (`">"|`) stays a pipe.
- A backslash-escaped `&` (odd number of backslashes before it) is literal text and not a separator. A `|` after an escaped `>` stays a pipe (3.8).
- `&&`, `||`, `;`, `|` split as today (3.4), except a `|` that directly follows an unquoted, unescaped `>` not preceded by `>`, `&` or `<` (`>|`, `N>|`), which is part of the redirection (2.5).
- Commands that already parse correctly keep their result, for example `pnpm add left-pad 2>/dev/null` returns `left-pad` (3.5).
- The parser stays pure, does no I/O, never throws and never logs the command (3.6).
- `types.ts`, the other organs and `apps/web` are not touched (3.7).
- `rawCommand` stays the intact segment text, redirections included. Only the token list used for matching changes.

**Scope:**
All inputs without an unquoted operator at the start of a word and without a lone unquoted `&` are unaffected. This includes:
- Quoted operators and quoted ampersands.
- Escaped ampersands (`\&`), a `|` after an escaped `>` (`\>|`) or after a quoted `>` (`">"|`), and the non-clobber forms `>>|`, `>&|`, `<>|` (3.8, 3.4).
- Version specifiers glued to package names.
- Commands joined by `&&`, `||`, `;`, `|`.
- Non-string and empty input.

## Hypothesized Root Cause

1. **No operator recognition in `parseSegment`**: `classifyToken` has no `redirection` kind and the walk over `rest` has no notion of "operator plus target". Operators and targets fall through to `package`. Confirmed by reading `parser.ts`.
2. **Quote information lost too early**: `tokenize` strips quotes, so the later stages cannot tell `>out` from `">out"`. Recognition must run on the raw tokens. This is why a new raw tokenizer is needed.
3. **Recognition would be too late if added after matching**: `matchInstallCommand` compares the leading tokens to the install table. `2>&1 npm i x` and `npm 2>&1 install x` do not match, so the install is not seen at all. Removal must run before `skipSegmentPrefix`.
4. **`&` missing from `splitSegments`**: only the doubled `&&` is handled, so a lone `&` stays in the segment text.
5. **`|` always a separator in `splitSegments`**: the splitter has no memory of the previous character, so the `|` of `>|` cuts the redirection in two. The target and every word after it move to a second segment, which is not an install command, and the real package is never parsed. Confirmed by running the current parser: `npm i >| out.log evil` returns `[">"]`.

## Correctness Properties

Property 1: Bug Condition - Redirections are ignored, packages are kept

_For any_ install command, and _for any_ redirections (standalone with target, glued, quoted target, descriptor duplication, clobber `>|` and `N>|`, standalone `N>&` and `*>&`) inserted at any token boundary of any of its segments, before the install words, between them, between an option and its value, or after the last word, the fixed `parseInstallCommand` SHALL return the same list of (ecosystem, name, version) as the command without redirections, and SHALL return no reference named after an operator or a target. A redirection with no target at the end of the segment SHALL be ignored without error. `rawCommand` SHALL still equal the full segment text.

**Validates: Requirements 1.9, 2.1, 2.2, 2.3, 2.4, 2.6, 2.7**

Property 2: Bug Condition - A descriptor duplication never swallows the next word

_For any_ descriptor duplication `d` (`N>&M`, `>&M`, `*>&M`, `N<&M`, `N<&-`, for example `2>&1` and `3<&0`) placed anywhere in an install command, and _for any_ registry package word `w` that follows it, the fixed parser SHALL still return `w`.

**Validates: Requirements 2.3, 2.8**

Property 3: Bug Condition - An unquoted, unescaped `&` separates two commands

_For any_ two commands `A` and `B` that contain no unquoted, unescaped `&` outside `&&` and redirections, and _for any_ separator among ` & `, `&`, ` &`, `& `, `parseInstallCommand(A + sep + B)` SHALL be deep-equal to `parseInstallCommand(A)` followed by `parseInstallCommand(B)`, `rawCommand` included. `&&`, `>&`, `<&`, `&>` and `&>>` SHALL NOT be split. `A` and `B` MAY contain escaped `&` (`\&`) and escaped `>` words: these are preservation examples, so they never count as separators or redirections and stay in their own command's result (`npm i \& evil` keeps `evil`). A separator preceded by an odd number of backslashes is not a separator and is excluded from the separator list of this property (it is covered by Property 4).

**Validates: Requirements 2.5, 3.8**

Property 7: Bug Condition - `>|` never acts as a pipe separator

_For any_ install command `C` without an unquoted `|` and _for any_ clobber redirection `r` (`>|` or `N>|`, standalone with a target `t`, or glued `>|t`) inserted at a token boundary of `C` (before the install words, between them, or after the last word), `splitSegments` SHALL NOT cut the command at the `|` of `r`, and `parseInstallCommand` SHALL return the same (ecosystem, name, version) list as `C`. A `|` is part of a clobber only when the `>` before it is unquoted, unescaped (even number of backslashes before it) and not preceded by `>`, `&` or `<`. Otherwise the `|` keeps its current meaning as a pipe: after a quoted `>`, after an escaped `>` (`echo \>| npm i evil`), and in `>>|`, `>&|`, `<>|` (`echo >>| npm i evil`). In those cases the install after the pipe SHALL still be analyzed.

**Validates: Requirements 1.9, 2.2, 2.5, 3.4, 3.8**

Property 4: Preservation - Inputs outside the bug condition keep the old result

_For any_ input where the bug condition does NOT hold (no unquoted operator word, no lone unquoted and unescaped `&`, no clobber `|` as defined by `isClobberPipe`), the fixed parser SHALL produce the same result as the old parser, preserving glued version specifiers, quoted operators, quoted ampersands, escaped ampersands (`\&`), a `|` after an escaped `>` (`\>|`) or in `>>|`, `>&|`, `<>|`, and the separators `&&`, `||`, `;`, `|`. The bug condition is a superset of the inputs where the two parsers differ (for example `echo > f` is in C but gives `[]` in both), so this property is one-directional: outside C the results are equal, inside C they may be equal or different.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8**

Property 5: Totality

_For any_ input, including arbitrary strings rich in `>`, `<`, `&`, `*`, digits, quotes and whitespace, and any non-string value, the fixed parser SHALL return an array and SHALL NOT throw.

**Validates: Requirements 2.7, 3.6**

Property 6: Preservation - The existing S1 properties stay true

_For any_ input, the eight existing properties in `parser.property.test.ts` (totality, names are substrings of the command, no install keyword means no result, `normalizedName`, count and order, non-registry specs, ecosystem/source/`rawCommand`, determinism) SHALL hold unchanged, with unchanged generators and unchanged `NUM_RUNS`.

**Validates: Requirements 3.5, 3.6**

## Fix Implementation

### Changes Required

**File**: `packages/core/src/parser.ts` (only file changed)

**Function**: `splitSegments`, `tokenize`, new `tokenizeRaw`, new `stripRedirections`, `parseSegment`

**Specific Changes**:

1. **Lone `&` in `splitSegments`** (1.5, 1.8, 2.5). Keep the `&&` branch first. Then add a branch for a single `&` outside quotes. It is a literal character of a redirection when the previous character of `command` is `>` or `<` (`2>&1`, `>&2`, `0<&-`), or when the next character is `>` (`&>`, `&>>`). In that case it is appended to `current`. Otherwise it calls `flush()` like `;`. The previous character is read from `command`, not from `current`, because `current` may just have been flushed. Outside quotes, a previous `>` is always unquoted, since a closing quote would itself be the previous character. Signature unchanged.

   ```
   FUNCTION isEscaped(command, i)
     // odd number of backslashes directly before command[i]
     RETURN countBackslashesBefore(command, i) IS ODD
   END FUNCTION

   FUNCTION isRedirectionAmpersand(command, i)
     RETURN NOT isEscaped(command, i)
            AND ( (command[i-1] IN ["<", ">"] AND NOT isEscaped(command, i-1))
                  OR command[i+1] = ">" )
   END FUNCTION
   ```

   An escaped `&` (`npm i \& evil`) is literal text and is never a separator. Without this guard the new separator would split `npm i \& evil` and hide `evil`, which the current parser reads as a package. It was checked by running both versions (see Known limitations).

1b. **`|` that is part of `>|` in `splitSegments`** (1.9, 2.5, 3.4). This branch is evaluated before the `||` and `;`/`|` branches, outside quotes only:

   ```
   FUNCTION isClobberPipe(command, i)
     // command[i] = "|"
     RETURN command[i-1] = ">"
            AND NOT isEscaped(command, i-1)
            AND command[i-2] NOT IN [">", "&", "<"]
   END FUNCTION
   ```

   When true, the `|` is appended to `current` and the walk continues with `i+1`. The three excluded predecessors keep `>>|`, `>&|` and `<>|` on the old path: they are not valid clobber forms, and treating their `|` as literal would let `echo >>| npm i evil` hide the second command. An escaped `>` (`echo \>| npm i evil`) is a literal character followed by a real pipe, so it still splits. Quotes need no check: a quoted `>` is followed by its closing quote, not by `|`.

   Interaction with `||` and `|` (decided, documented, tested):

   | Input | Segments | Why |
   |---|---|---|
   | `a >\|\| b` | `a >\|`, `b` | The clobber rule runs first (longest operator, as the shell lexer does). The second `\|` is then a plain pipe. `b` is its own segment, so nothing is hidden. In a real shell this input is a syntax error. |
   | `npm i >\| f \| npm i evil` | `npm i >\| f`, `npm i evil` | `>\|` is consumed by its segment, the following `\|` is a real pipe. `evil` is checked. |
   | `npm i >\| f && npm i evil` | `npm i >\| f`, `npm i evil` | `&&` is unaffected. |
   | `npm i >\|` | `npm i >\|` | Operator without target, ignored without error (2.7). |
   | `a >>\| b` | `a >>`, `b` | Not a clobber form, old behavior. |

   The backslashes before pipes in the table cells are Markdown table escaping only. The real commands are `a >|| b`, `npm i >| f | npm i evil`, `npm i >| f && npm i evil`, `npm i >|` and `a >>| b`.

2. **`tokenizeRaw`** (new, exported). It is the current body of `tokenize` up to and including the final `flush()`, returning the raw tokens with quotes kept. `tokenize` becomes `tokenizeRaw(segment).map(stripOuterQuotes)`. Output of `tokenize` is byte-for-byte what it is today.

3. **`REDIRECTION_OPERATOR`** (new, private constant). A closed, anchored regex tested against a raw token:

   ```
   /^(?:\d*[<>]&|\*>&|&>>?|\*>>?|\d*>\||\d*(?:>>?|<))/
   ```

   Alternatives are ordered so the longer forms are tried first (`2>&` and `2>|` before `2>`). It is anchored at the start and has no nested quantifier, so it is linear. A raw token that starts with a quote cannot match, which gives 3.2 for free. `\d*` covers `N`; `*` covers the PowerShell forms; `&>` and `&>>` cover the bash all-streams forms; `\d*>\|` covers `>|` and `N>|`; `\d*[<>]&` covers `>&`, `N>&`, `<&`, `N<&`, and `*>&` has its own alternative.

   Effect on the word kinds (operator length against word length decides):

   | Word | Match | Kind | Result |
   |---|---|---|---|
   | `>\|`, `2>\|` | whole word | standalone | drops itself and the next word |
   | `>\|out.log` | `>\|` only | glued | drops only itself |
   | `2>&`, `>&`, `*>&`, `<&` | whole word | standalone | drops itself and the next word (2.2) |
   | `2>&1`, `>&2`, `*>&1`, `3<&0`, `0<&-` | `N>&` or `N<&` prefix | duplication | drops only itself (2.8) |

4. **`stripRedirections(tokens: string[]): string[]`** (new, exported, pure). It receives raw tokens and returns raw tokens.

   ```
   FUNCTION stripRedirections(tokens)
     kept := []
     i := 0
     WHILE i < tokens.length
       m := REDIRECTION_OPERATOR.exec(tokens[i])
       IF m = null THEN kept.push(tokens[i])
       ELSE IF m[0].length = tokens[i].length THEN i := i + 1   // standalone: also drop its target
       // ELSE glued or descriptor duplication: drop this word only
       i := i + 1
     END WHILE
     RETURN kept
   END FUNCTION
   ```

   Only a word that is exactly an operator swallows the next word (2.2, 2.7: at the end of the list the skipped index is simply past the end). `2>&1`, `>&2`, `*>&1`, `3<&0`, `0<&-` have a non-empty remainder, so they drop only themselves (2.3, 2.8). `>&`, `2>&`, `*>&`, `>|` and `2>|` alone are standalone, consistent with 2.2. `>|out.log` has a remainder, so it drops only itself. A glued word whose target is quoted (`>"my log.txt"`) is one raw token, so it drops as one word (2.1).

5. **`parseSegment`** (private). Replace `matchInstallCommand(skipSegmentPrefix(tokenize(segment)))` with:

   ```
   tokens := stripRedirections(tokenizeRaw(segment)).map(stripOuterQuotes)
   match  := matchInstallCommand(skipSegmentPrefix(tokens))
   ```

   Redirections are removed before the prefix skip and the table match, so `2>&1 npm i x`, `> log npm i x`, `sudo > f npm i x` and `npm 2>&1 install x` are analyzed correctly, and a redirection between a value option and its value (`--registry 2>&1 https://r`, `--registry > f https://r`) cannot shift the `skip-with-next` logic. `buildRef` still receives the original `segment` as `rawCommand` (redirections included). `stripOuterQuotes` stays private and is reused as is.

6. **No other change.** `classifyToken`, `matchInstallCommand`, `skipSegmentPrefix`, `splitNameAndVersion`, `buildRef`, `parseInstallCommand` (including its `try/catch` and its type guard) are unchanged. No import, no new dependency, no I/O, no logging.

### Requirement mapping

| Design element | Criteria |
|---|---|
| `isRedirectionAmpersand` branch in `splitSegments` (with `isEscaped`) | 1.5, 1.8, 2.5, 3.3, 3.4 |
| `isClobberPipe` branch in `splitSegments` | 1.9, 2.5, 3.4 |
| `>\|` and `N>\|` alternative in `REDIRECTION_OPERATOR`, standalone and glued | 1.9, 2.1, 2.2 |
| `N>&`, `*>&` standalone (swallow target) and `N<&M` duplication (ignore only itself) | 2.1, 2.2, 2.3, 2.8 |
| `tokenizeRaw` and `tokenize` defined through it | 3.2, 3.3, keeps tokenize tests |
| `REDIRECTION_OPERATOR` (first alternatives, quote-leading words never match) | 1.1, 1.3, 1.4, 1.6, 2.1, 3.1, 3.2 |
| `stripRedirections`, standalone branch | 1.3, 1.7, 2.2, 2.4, 2.7 |
| `stripRedirections`, glued and duplication branch | 1.1, 1.2, 1.4, 2.3, 2.6, 2.8 |
| Removal before `skipSegmentPrefix` and `matchInstallCommand` | 1.7, 2.4, bypass cases (`2>&1 npm i x`, `npm 2>&1 install x`) |
| `rawCommand` untouched, `buildRef` called with the original segment | 3.5, existing S1 property 7 |
| No change to `types.ts`, other files, `apps/web` | 3.7 |
| Glued form not recognized by design | 4.1 |
| `isEscaped` guard on `&` (`npm i \& evil` stays literal) and on the `>` of `isClobberPipe` (`echo \>\| npm i evil` still pipes) | 3.8 |
| `isClobberPipe` exclusion of `>`, `&`, `<` before the `>` (`echo >>\| npm i evil` still pipes) | 2.5, 3.4, 3.8 |
| Not fixed: newline, subshell, `$(...)`, backticks (pre-existing bypass) | 4.2, 4.3, 4.4, 4.5 |
| Not fixed: escaped `\|` and `\;` cut the segment | 4.6 |
| Not fixed: wrappers other than `sudo` (`time`, `env`, `nohup`) | 4.7 |
| Not fixed: blocks and conditionals (`{ ...; }`, `if ...; fi`) | 4.8 |
| Not fixed: `{fd}>file` before the command | 4.9 |
| Not fixed: process substitution as the command word | 4.10 |
| Not verified: bash rules for `&` and `>\|` applied to PowerShell and cmd | 4.11 |

### Known limitations (accepted, documented, not fixed)

Groups follow `bugfix.md`: (a) 4.1, (b) 4.2 to 4.10, (c) 4.11. Entries were checked by reading `parser.ts` and by running the pure parser functions (parsing only, no package or command executed). The entries added for escaping (3.8) and the exclusion in `isClobberPipe` were checked by reasoning only and must be pinned by the unit tests below. Group (a) can only produce a false alarm, group (b) can let an install through unchecked, group (c) is unverified.

#### (a) Fail-closed limits (an extra word is read, a package is never hidden) — maps to 4.1

- `npm i lodash>out.log` (4.1): the word starts with the package name. It cannot be told from `requests>=2.0`, so it is read as the single word `lodash>out.log`. The target is never separated from a real package. `npm i lodash>|out.log` and `npm i lodash>| evil` are not in this group: they are in the bug condition (the `|` follows an unquoted `>`), differ from the legacy parser, and give `lodash>|out.log` and `lodash>|`, `evil` after the fix (see Examples).
- Heredoc `<<EOF` and here-string `<<<x`: `<<` matches the `<` alternative with a remainder, so only that word is dropped. `npm i lodash <<EOF evil` returns `lodash`, `evil`. `npm i lodash << EOF evil` and `npm i lodash <<< evil` also return the delimiter or content word (`EOF`, `evil`) as an extra word. No following package is dropped, because `<<` alone is a glued match, not a standalone one.
- Process substitution used as an argument, `npm i <(echo x) evil` and `npm i lodash >(cat) evil`: the first word is dropped (it is glued) and the remaining words (`x)`, `evil`) are read as packages. `npm i lodash <(npm i evil)` returns `lodash`, `i`, `evil)`. Extra words only.
- `{fd}>file` and `{fd}> file` after the install words: not an operator, so `{fd}>out`, `out` and the following words are all read as packages. Extra words only.
- Operators separated by spaces (`2 > f`, `& >out`): `2` stays as an extra word (`npm i 2 > f evil` returns `2`, `evil`). `&` splits, as in a real shell.
- Newline between two commands when the install comes first (`npm i lodash\nnpm i evil`): the newline is whitespace, so both commands stay in one segment and `npm`, `i`, `evil` are read as packages. Extra words only. The same input with a non-install command first is limit (b).
- A backslash-escaped `&` after the install words (3.8, preserved): `npm i \& evil` returns `\&` and `evil` (the `isEscaped` guard in `splitSegments` keeps it that way). `npm i lodash \& npm i evil` returns `lodash`, `\&`, `npm`, `i`, `evil`.
- `\>>|` (escaped first `>`, then `>|`): the clobber rule excludes a `>` preceded by `>`, so the `|` splits as before (3.8, preserved). A real shell reads a literal `>` and then `>|`. The parser reads one extra segment. Nothing is hidden.

#### (b) Pre-existing bypass limits (an install is hidden), out of scope

These hide an install on the current parser and still hide it after the fix. Verified: `parseInstallCommand` returns no package for each input. They are not part of this bugfix and are handled in a separate bug (bugfix.md 4.2 to 4.10).

- Newline separator, install not first (`cd app\nnpm i evil`) (4.2). Also `echo a\\\nnpm i evil`.
- Subshell `(npm i evil)` (4.3).
- Command substitution `echo $(npm i evil)` (4.4).
- Backticks ``echo `npm i evil` `` (4.5). Verified: returns no package.
- Escaped separators (4.6): `npm i \| evil` and `npm i \; evil` return only `\`. The splitter cuts at the `|` or `;` even though the shell passes them as arguments, and `evil` ends up in a segment that is not an install. This differs on purpose from escaped `&` (3.8), which is preserved as literal.
- Wrapper commands other than `sudo` (4.7): `time npm i evil`, `env npm i evil`, `nohup npm i evil` return no package. This is the existing `skipSegmentPrefix` behavior and is not caused by redirections.
- Blocks and conditionals (4.8): `{ npm i evil; }` and `if true; then npm i evil; fi`.
- `{fd}>file` placed before the command (4.9): `{fd}>log npm i evil` returns no package, because `{fd}>log` is not removed and the install no longer starts the segment.
- Process substitution as a command word (4.10): `echo <(npm i evil)` and `cat >(npm i evil)`. The segment starts with `echo` or `cat`, so no install is matched. (As an argument of an install command it is group (a).)

#### (c) Shell semantics (not verified) — maps to 4.11

- The rules for `&` (separator) and `>|` (clobber, not a pipe) are bash rules. In PowerShell and cmd the meaning of these two operators was not verified (4.11). Nothing in the parser depends on the shell name, and no test asserts PowerShell or cmd behavior for them.

Not a limit: a lone `&` inside an unquoted URL (`npm i https://x/?a=1&b=2`) now splits, as a real shell does. Verified: the result is `[]` before and after, because the left part is a non-registry spec and `b=2` is a separate command in the shell too. No package of the real install is hidden. The split text can only hide a word that the shell itself would run as a separate command.

Regression guards (3.8, part of the fix, not limits): without `isEscaped`, the new `&` separator would hide `evil` in `npm i \& evil`, and a `>|` rule without the escape and predecessor checks would hide `evil` in `echo \>| npm i evil` and `echo >>| npm i evil`. Unit tests below pin `npm i \& evil` -> `evil`, `echo \>| npm i evil` -> install still analyzed (`evil`), and `echo >>| npm i evil` -> `evil`.

## Testing Strategy

### Validation Approach

Two phases. First, write the tests for the buggy inputs and run them on the unfixed parser to observe the failures. Then apply the fix and check that they pass and that behavior outside the bug condition is identical to the old parser. Tests never touch the network and need no fixtures (the parser is pure). Run with `pnpm test` and `pnpm lint`.

New files in `packages/core/test/`, all additive. Existing test files and the existing generators are not modified.

- `parser.redirections.test.ts`: unit tests.
- `parser.redirections.property.test.ts`: fast-check properties 1 to 5 and 7.
- `parser.redirections.generators.ts`: redirection arbitraries and the insertion helper.
- `parser.legacy.ts`: a frozen copy of the old `splitSegments`, `tokenize` and `parseInstallCommand` pipeline, used only as the oracle for Property 4. It reuses the unchanged exports (`skipSegmentPrefix`, `matchInstallCommand`, `classifyToken`, `splitNameAndVersion`, `buildRef`) and re-implements only the changed pieces.

### Exploratory Bug Condition Checking

**Goal**: Show the bug on the unfixed parser and confirm the root cause (operators reach `classifyToken`; lone `&` is not a separator; removal is needed before matching).

**Test Plan**: Run the unit table below on the unfixed code, before the fix.

**Test Cases**:
1. **Trailing duplication**: `pnpm install --frozen-lockfile 2>&1` (will fail: returns `2>&1`)
2. **Standalone operators**: `npm i lodash > out.log`, `< in.txt`, `&> all.log` (will fail)
3. **Lone ampersand**: `npm i lodash & echo done`, `npm i lodash&echo done` (will fail)
4. **Leading redirection hides the install**: `2>&1 npm i x` (will fail: no ref returned, the hook would let the install through)
5. **Glued package**: `npm i lodash>out.log` (passes by design; documents 4.1)
6. **Clobber hides a package**: `npm i >| out.log evil` (will fail: returns `>` and no `evil`), `npm i lodash>| evil` (will fail: returns `lodash>`, `evil` hidden), `npm i lodash>|out.log` (will fail: returns `lodash>`)
6b. **Escaped `>` and even backslashes**: `echo \>& npm i evil` (will fail: no package), `npm i \\& evil` (will fail: returns `\\&` and `evil`)
7. **Standalone duplication and `N<&M`**: `npm i 2>& 1 evil`, `npm i 3<&0 lodash` (will fail: extra words)

**Expected Counterexamples**:
- Refs named `2>&1`, `>`, `out.log`, `&`, `echo`, `done`, `2>&`, `3<&0`.
- `evil` missing from the result of `npm i >| out.log evil`.
- No refs for `2>&1 npm i x` and `npm 2>&1 install x`.
- Possible causes: no operator recognition, quotes lost before recognition, removal after matching, `&` missing from `splitSegments`.

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed parser returns the expected result.

**Pseudocode:**
```
FOR ALL X WHERE isBugCondition(X) DO
  result := parseInstallCommand'(X)
  ASSERT no ref in result is an operator or a redirection target
     AND every non-redirection package of X is in result, in order
     AND every unquoted, unescaped "&" outside && and redirections separates two commands
     AND every clobber "|" (after an unquoted, unescaped ">" not preceded by ">", "&", "<") does not split
     AND every complete descriptor duplication ignores only itself
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does not hold, the fixed parser equals the old one.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT parseInstallCommand_legacy(X) = parseInstallCommand'(X)
END FOR
```

**Testing Approach**: Property-based, because the input space (quotes, versions, separators) is wide and the existing generators already cover it.

**Test Plan**: The generator for Property 4 combines `structuredSegment` and `commandWithoutInstall` (existing) joined with `&&`, `||`, `;`, `|`, plus quoted `&` and quoted `>` words (including `">"|` before a pipe), escaped `&` (`\&`, `\\\&`), escaped `>` words (`\>out`), `\>|` and `\>&` fragments, and the non-clobber forms `>>|`, `>&|`, `<>|`. It filters with an independent `isBugCondition` predicate written in the test (not imported from the parser). The predicate mirrors the scanner of `splitSegments` (quote state without backslash escapes for quotes, greedy `&&` pairing, odd-backslash escape test, the `isClobberPipe` exclusions), and uses its own copy of the `REDIRECTION_OPERATOR` regex for the word clause. The filter removes only inputs in C. Inputs in C where both parsers agree are also removed, which is accepted because the property is one-directional (see Property 4).

**Test Cases**:
1. **Version specifiers**: `pip install requests>=2.0`, `<`, `<=`, `~=`, `!=`, `requests[socks]>=2` (3.1)
2. **Quoted operators**: `npm i ">out"`, `npm i ">"=1` (3.2)
3. **Quoted ampersand**: `npm i "a&b"`, `npm i 'x>y'` (3.3)
3b. **Escaped ampersand and escaped `>`**: `npm i \& evil`, `echo \>| npm i evil`, `echo >>| npm i evil` (3.8). Pinned from the legacy copy. `echo \>& npm i evil` and `npm i \\& evil` are not here: they are in C (fixed behavior in the unit table).
3c. **Quoted `>` before a pipe**: `npm i lodash ">"| npm i evil` returns `lodash`, `>`, `evil` before and after (3.3, 3.4). Pinned from the legacy copy.
4. **Separators**: the existing `splitSegments` table (3.4)
5. **Already correct**: `pnpm add left-pad 2>/dev/null` returns `left-pad` before and after (3.5)

The expected values of items 1 to 3 are pinned from the legacy copy, not guessed.

### Unit Tests

Exact examples from the PR #73 table (the current-behavior cases of `bugfix.md`), asserted through `parseInstallCommand(…, "hook")` and, for the `&` cases, also through `splitSegments`:

| Case | Command | Expected names |
|---|---|---|
| 1.1 / 2.6 | `pnpm install --frozen-lockfile 2>&1` | none |
| 1.2 | `npm install lodash 2>&1` | `lodash` |
| 1.3 | `npm i lodash > out.log` | `lodash` |
| 1.3 | `npm i lodash < in.txt` | `lodash` |
| 1.3 | `npm i lodash &> all.log` | `lodash`, and `splitSegments` returns one segment |
| 1.4 | `npm i lodash >out.log 2> err.log` | `lodash` |
| 1.5 | `npm i lodash & echo done` | `lodash`; `splitSegments` gives `npm i lodash`, `echo done` |
| 1.8 | `npm i lodash&echo done` | `lodash`; same two segments |
| 1.6 | `npm i lodash *> out.log` and `npm i lodash *>> out.log` | `lodash` |
| 1.7 / 2.4 | `npm i > out.log lodash` | `lodash` |
| 2.1 | `npm i lodash >"my log.txt"` and `npm i lodash 2>'err log.txt'` | `lodash` |
| 2.7 | `npm i lodash >` and `npm i lodash 2>` | `lodash`, no throw |
| 2.8 | `npm i 2>&1 lodash`, `npm i >&2 lodash`, `npm i *>&1 lodash`, `npm i 0<&- lodash`, `npm i 3<&0 lodash`, `npm i 3<&0 4<&1 lodash`, `npm i *>&1 *>&2 lodash` | `lodash` |
| 1.9 / 2.2 / 2.5 | `npm i >\| out.log evil` | `evil`; `splitSegments` returns one segment |
| 1.9 / 2.1 / 2.2 | `npm i >\|out.log evil` (glued, ignores only itself) | `evil` |
| 1.9 / 2.2 | `npm i 2>\| out.log evil` | `evil` |
| 2.2 | `npm i 2>& 1 evil`, `npm i 2>& evil`, `npm i >& out.log evil`, `npm i *>& 1 lodash` (standalone, swallow target) | `evil`, none, `evil`, `lodash` |
| 2.2 | `npm i <& 3 evil`, `npm i 0<& evil` (standalone `<&`) | `evil`, none |
| 2.7 | `npm i >\|`, `npm i lodash >\|`, `npm i 2>&` | none, `lodash`, none; no throw |
| 2.5 / 3.4 | `a >\|\| b`; `npm i >\| f \| npm i evil`; `npm i >\| f && npm i evil` | `splitSegments`: `a >\|`, `b`; `npm i >\| f`, `npm i evil`; same; `evil` for the last two |
| 2.5 / 3.4 | `a >>\| b` | `splitSegments` cuts at the `\|` as today: `a >>`, `b` |
| 3.3 / 3.4 | `npm i ">\|" evil` and `npm i lodash ">"\| npm i evil` | quoted `>` never makes the `\|` literal: first returns `>\|`, `evil`; second returns `lodash`, `>`, `evil` (same as legacy; `splitSegments` returns `npm i lodash ">"`, `npm i evil`) |
| 3.8 | `npm i \& evil` | `evil` is present (the result is `\&`, `evil`; escaped `&` is literal, `splitSegments` returns one segment) |
| 3.8 | `echo \>\| npm i evil` | `evil` (install still analyzed; `splitSegments` returns `echo \>`, `npm i evil`) |
| 3.8 / 2.5 | `echo >>\| npm i evil` | `evil` (`>>\|` is not a clobber; `splitSegments` returns `echo >>`, `npm i evil`) |
| 3.8 / 2.5 | `echo >&\| npm i evil`, `echo <>\| npm i evil` | `evil` |
| 2.5 / 3.8 (bug condition) | `echo \>& npm i evil` (today: no package) | `evil`; `splitSegments` returns `echo \>`, `npm i evil` (the `&` after an escaped `>` is a separator) |
| 2.5 / 3.8 (bug condition) | `npm i \\& evil` (two backslashes: `&` is not escaped; today: `\\&`, `evil`) | `\\`; `splitSegments` returns `npm i \\`, `evil` |
| 1.9 / 2.5 (bug condition) | `npm i lodash>\|out.log` (today: `lodash>`) | `lodash>\|out.log`; `splitSegments` returns one segment |
| 1.9 / 2.5 (bug condition) | `npm i lodash>\| evil` (today: `lodash>`, `evil` hidden) | `lodash>\|`, `evil`; `splitSegments` returns one segment |
| bypass | `2>&1 npm i x`, `> log npm i x`, `npm 2>&1 install x`, `sudo > f npm i x` | `x` |
| bypass (bug condition) | `npm i --registry > f https://r.example x` (today: `f`, `x`) | `x`; the standalone `>` and its target `f` are removed before the value option is handled, so `https://r.example` is the registry value |
| bypass (non-regression guard) | `npm i --registry 2>&1 https://r.example x` (today: `x`, `2>&1` is taken as the `--registry` value) | `x`, unchanged |
| 3.1 | `pip install requests>=2.0` (and `<`, `<=`, `~=`, `!=`, extras) | `requests` with the same version |
| 3.2 | `npm i ">out"`, `npm i ">"=1` | same as the legacy output |
| 3.3 | `npm i "a&b"`; `splitSegments('npm i "a&b"')` | one segment, name `a&b` |
| 3.4 | `a && b`, `a \|\| b`, `a ; b`, `a \| b` | existing `splitSegments` table unchanged |
| 3.5 | `pnpm add left-pad 2>/dev/null` | `left-pad` |
| 4.1 | `npm i lodash>out.log` | documented: result equals the legacy output |
| 4.2 to 4.5 (b) | `cd app\nnpm i evil`, `(npm i evil)`, `echo $(npm i evil)`, ``echo `npm i evil` `` | none, before and after the fix. Pinned as documentation of the open bypass, so a future fix flips these tests on purpose |
| (a) fail-closed | `npm i lodash <<EOF evil`, `npm i <(echo x) evil`, `npm i {fd}>out evil`, `npm i lodash\nnpm i evil` | `evil` is present in each result (extra words allowed) |

Additional unit tests:
- `rawCommand` equals the full segment, redirections included, for each row above.
- `tokenizeRaw` keeps quotes (`>"a b"` stays one token with its quotes).
- `tokenize` is unchanged on the existing three tests.
- `stripRedirections`: standalone swallows one word, glued drops one word, duplication drops one word, quote-leading word kept, empty list, operator as last word.
- `splitSegments` does not split `2>&1`, `>&2`, `3<&0`, `0<&-`, `&>`, `&>>`, `&&`, `>|`, `2>|`, `\&`, `\\\&` (three backslashes), and splits `\\&` (two backslashes), `\>|`, `>>|`, `\>&`, and splits `a & b`, `a&b`, `a &b`, `a& b`, `a \| b`, `a >> | b` (with a space), `a >>| b`.
- `stripRedirections` on raw tokens: `[">|", "f", "evil"]` gives `["evil"]`; `[">|f", "evil"]` gives `["evil"]`; `["2>&", "1", "evil"]` gives `["evil"]`; `["3<&0", "lodash"]` gives `["lodash"]`; `["*>&", "1"]` gives `[]`.

### Property-Based Tests

All use `fast-check` with `NUM_RUNS = 100` like the existing file.

- **Property 1** (invariance): take `structuredSegment`, split its tokens, insert 0 to 3 redirection units (`op target`, glued, quoted target, duplication, trailing bare operator) at random token boundaries. The unit generator draws its operator from `>`, `>>`, `<`, `N>`, `N>>`, `N<`, `&>`, `&>>`, `*>`, `*>>`, `>|`, `N>|`, `N>&`, `>&`, `*>&`, `N<&M` (with N and M from `fc.nat(99)`), using the standalone form (operator, then a target word) for every operator except `N>&M`, `>&M`, `*>&M`, `N<&M`, which also appear as one complete word. Insertion points include before the command, inside multi-word commands (`python -m 2>&1 pip install`) and between an option and its value. Assert that (ecosystem, name, version) equals `generated.packages`, that no ref name appears in the operator or target list, and that `rawCommand` equals the modified segment.
- **Property 2** (duplication): for generated `d` and a generated package token `w`, `parseInstallCommand(\`${prefix} ${d} ${w}\`)` contains `w`, for both ecosystems. The generator for `d` draws from `N>&M`, `>&M`, `*>&M`, `N<&M` and `N<&-`, with N and M from `fc.nat(99)`.
- **Property 3** (ampersand): generate `A` and `B` from `structuredSegment` and `commandWithoutInstall`, join with each `&` separator form, and compare with `[...parse(A), ...parse(B)]` by deep equality. Generators exclude `A` ending in `>` or `<`, since `>&` is a redirection, and `B` starting with `>`, since `&>` is a redirection. `A` and `B` also draw words from escaped `&` (`\&`) and escaped `>` (`\>out`, `\>`). The test counts only unescaped `&` as separators and never counts these words as separators or redirections. A second arm joins `A` and `B` with an escaped `&` (`A + " \\& " + B`) and asserts a single segment, with `parseInstallCommand` equal to the legacy oracle.
- **Property 7** (`>|` is never a pipe): take `structuredSegment`, insert a clobber unit (`>| t`, `N>| t`, `>|t`, with `t` a plain word) at a random token boundary, and assert that `splitSegments` returns the same number of segments as for the original, that no segment boundary falls inside the unit, and that the parsed (ecosystem, name, version) list equals the original. A second arm joins `echo \>` and an install command with `|` and asserts that the `|` still splits and the install is found. A third arm does the same with `echo >>`, `echo >&` and `echo <>` before the `|`. The generator draws escaped `>` (`\>`, `\\\>`) and the escaped `>` is never counted as a redirection. A `>` preceded by an even number of backslashes (`\\>|`) is unescaped and is a clobber. A fourth arm glues `>|` to the last word (`lodash>|out`, `lodash>| t`) and asserts that the word and every word after it are still returned, none hidden.
- **Property 4** (preservation): compare with the legacy oracle on the Preservation generator described above.
- **Property 5** (totality): add `fc.stringOf(fc.constantFrom(">", "<", "&", "*", "2", "1", "-", " ", "\"", "'", ";", "|", "a", "npm i "))` to a new totality property. The existing totality property is left as is.
- **Property 6**: no new code. The existing file runs unchanged, and CI fails if it is edited to weaken a property.

### Integration Tests

- Run `parseInstallCommand` on the full qa-replay command from PR #73 and check that the gate-facing result is the empty list for the frozen-lockfile case.
- Existing `packages/core` tests that consume the parser (gate, CLI, MCP paths) run unchanged and must still pass with `pnpm test`.
- `pnpm lint` must pass. The parser still has no import other than `normalize` and the contract types.
