# Bugfix Requirements Document

## Introduction

The install-command parser reads shell redirections as package names. A healthy command such as `pnpm install --frozen-lockfile 2>&1` yields the "package" `2>&1`, which does not exist on the registry. The phantom-gate hook then blocks a command that is safe. The qa-replay agent found this (PR #73, docs/qa/2026-12-02-replay.md).

The same defect affects every redirection form (`>`, `>>`, `<`, `N>`, `&>`, `N>&M`, and the PowerShell forms `*>` and `*>>`) and the lone `&` command separator. Redirection targets (`out.log`, `in.txt`) are also read as packages.

Known and accepted limitation: a redirection glued directly to a package name (`npm i lodash>out.log`) stays misread. It is documented here and not fixed.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a command ends with a descriptor duplication such as `pnpm install --frozen-lockfile 2>&1` THEN the system reads `2>&1` as a package name
1.2 WHEN a package is followed by `2>&1` (`npm install lodash 2>&1`) THEN the system returns `lodash` and `2>&1` as packages
1.3 WHEN an unquoted redirection operator stands alone (`npm i lodash > out.log`, `npm i lodash < in.txt`, `npm i lodash &> all.log`) THEN the system reads the operator and its target word as packages
1.4 WHEN an operator is glued to its target and mixed with a standalone operator (`npm i lodash >out.log 2> err.log`) THEN the system reads `>out.log`, `2>` and `err.log` as packages
1.5 WHEN a `&` character appears outside quotes, isolated (`npm i lodash & echo done`) THEN the system does not treat it as a command separator and reads `&`, `echo` and `done` as packages
1.8 WHEN a `&` character appears outside quotes, glued to its neighbours (`npm i lodash&echo done`) THEN the system does not treat it as a command separator and reads the glued word and `done` as packages
1.6 WHEN the PowerShell redirection forms `*>` or `*>>` appear unquoted THEN the system reads the operator and its target as packages
1.7 WHEN a redirection precedes a package (`npm i > out.log lodash`) THEN the system reads `>` and `out.log` as packages in addition to `lodash`
1.9 WHEN an unquoted `|` follows an unquoted `>` (`npm i >| out.log evil`) THEN the system reads the `|` as a pipe separator, so the words after it (`out.log evil`) are parsed as a second command and the package `evil` is hidden (an install that is never checked)

### Expected Behavior (Correct)

2.1 WHEN a word starts with an unquoted redirection operator (`>`, `>>`, `<`, `N>`, `N>>`, `N<`, `&>`, `&>>`, `N>&M`, `N<&M`, `>&M`, `*>&M`, `>|`, `N>|`, `*>`, `*>>`, where N and M are sequences of digits), even if its target is quoted (`>"my log.txt"`, `2>'err log.txt'`) THEN the system SHALL NOT treat that word as a package
2.2 WHEN an unquoted redirection operator stands alone (`>`, `>>`, `<`, `N>`, `N>>`, `N<`, `&>`, `&>>`, `>&`, `N>&` (e.g. `2>&`), `*>&`, `>|`, `N>|`, `*>`, `*>>`, where N is a sequence of digits) THEN the system SHALL ignore the operator and the next word, which is its target (this includes standalone `>|`, as in `npm i >| out.log evil`, which ignores `out.log` and keeps `evil`); a glued `>|` (`>|out.log`) SHALL ignore only that single word
2.3 WHEN an unquoted redirection operator is glued to its target (`>out.log`, `2>/dev/null`) or is a descriptor duplication (`2>&1`, `>&2`) THEN the system SHALL ignore only that single word
2.4 WHEN a package appears after a redirection (`npm i > out.log lodash`) THEN the system SHALL still return that package
2.5 WHEN the character `&` appears outside quotes and is not escaped, isolated or glued (`npm i lodash&echo done`), THEN the system SHALL treat it as a separator between two commands, unless it is part of `&&` or of a redirection (`>&`, `<&`, `&>`), so `2>&1`, `>&2`, `0<&-` and `&>` SHALL NOT be split; likewise, an unescaped `|` that immediately follows an unquoted, unescaped `>` (`>|`, `N>|`) is part of that redirection and SHALL NOT be treated as a pipe separator, so `npm i >| out.log evil` still returns `evil`, provided the character before that `>` is neither `>`, nor `&`, nor `<`; in `>>|`, `>&|` and `<>|` the `|` SHALL remain a pipe separator as before; an escaped `&` or an escaped `>` is covered by 3.8
2.6 WHEN the command is `pnpm install --frozen-lockfile 2>&1` THEN the system SHALL return no packages
2.7 WHEN a redirection is the last word and has no target THEN the system SHALL ignore the operator and return the remaining packages without error
2.8 WHEN a complete descriptor duplication appears (`2>&1`, `>&2`, `*>&1`, `0<&-`, and the `N<&M` forms such as `3<&0`) THEN the system SHALL treat it as having no target and SHALL ignore only that word, so the next word is never swallowed (`npm i 2>&1 lodash` returns `lodash`), because a parser that ignores one word too many would let a package through unchecked

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a version specifier is glued to a package name, even unquoted (`pip install requests>=2.0`) THEN the system SHALL CONTINUE TO return `requests` with version `>=2.0`, and likewise for `<`, `<=`, `~=`, `!=` and forms with extras
3.2 WHEN a word begins with a quoted character (`">out"`, `">"=1`) THEN the system SHALL CONTINUE TO treat it as a plain word and never as a redirection
3.3 WHEN `&` or `>` appears inside quotes THEN the system SHALL CONTINUE TO treat it as literal text, neither separating commands nor redirecting
3.4 WHEN the separators `&&`, `||`, `;` or `|` appear THEN the system SHALL CONTINUE TO split commands as it does today, except that a `|` right after an unquoted `>` is part of the `>|` redirection and is not a separator when the character before that `>` is neither `>`, `&` nor `<` (see 2.5); `>>|`, `>&|` and `<>|` keep separating
3.5 WHEN a command already parses correctly (`pnpm add left-pad 2>/dev/null` returns `left-pad`) THEN the system SHALL CONTINUE TO return the same result
3.6 WHEN the parser runs on any input THEN the system SHALL CONTINUE TO be pure, perform no I/O, never throw and never log the command
3.7 WHEN this fix is applied THEN the system SHALL CONTINUE TO leave `packages/core/src/types.ts`, other organs' code and `apps/web` unchanged
3.8 WHEN an unquoted `&` is preceded by an odd number of backslashes (`npm i \& evil`), or an unquoted `|` follows an escaped `>` (`echo \>| npm i evil`) THEN the system SHALL CONTINUE TO treat the `&` as a plain character and not a separator, so `npm i \& evil` keeps `evil`, and to treat the `|` as a pipe, so `echo \>| npm i evil` still analyzes the install

### Known Limitations (Accepted, Not Fixed)

#### (a) Fail-closed limits (an extra word is read, a package is never hidden)

4.1 WHEN a redirection is glued directly to a package name (`npm i lodash>out.log`) THEN the system will continue to misread the word, because the parser cannot tell it from a version specifier such as `requests>=2.0`; the result adds an extra word and never hides a package

#### (b) Pre-existing bypass limits (an install is hidden), out of scope

These limits exist today and were verified on the current parser. They are NOT part of this bugfix and MUST be handled in a separate bug.

4.2 WHEN a newline separates two commands (`cd app\nnpm i evil`) THEN the system will continue to return no package, so the install of `evil` is not checked
4.3 WHEN an install runs inside a subshell (`(npm i evil)`) THEN the system will continue to return no package
4.4 WHEN an install runs inside a command substitution `$(...)` (`echo $(npm i evil)`) THEN the system will continue to return no package
4.5 WHEN an install runs inside backticks (``echo `npm i evil` ``) THEN the system will continue to return no package
4.6 WHEN a separator is escaped (`npm i \| evil`, `npm i \; evil`) THEN the system will continue to cut at the `|` or `;` although the shell passes it as an argument, so `evil` lands in a segment that is not an install and is not checked
4.7 WHEN the install follows a wrapper command other than `sudo` (`time npm i evil`, `env npm i evil`, `nohup npm i evil`) THEN the system will continue to return no package
4.8 WHEN an install runs inside a block or a conditional (`{ npm i evil; }`, `if true; then npm i evil; fi`) THEN the system will continue to return no package
4.9 WHEN a `{fd}>file` redirection is placed at the start of a command (`{fd}>log npm i evil`) THEN the system will continue to return no package, because the install no longer starts the segment
4.10 WHEN an install runs inside a process substitution used as the command word (`echo <(npm i evil)`, `cat >(npm i evil)`) THEN the system will continue to return no package

#### (c) Shell semantics (not verified)

4.11 WHEN the command is written for PowerShell or cmd THEN the system applies bash rules for `&` and `>|`, and the behavior of those two operators in PowerShell and cmd has not been verified

## Bug Condition

```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type InstallCommand (token list, quoting known)
  OUTPUT: boolean

  RETURN ( EXISTS word w IN X.words WHERE
             startsWithUnquotedRedirectionOperator(w)
             AND NOT isGluedToPackageName(w) )
         OR ( EXISTS character c IN X WHERE
                c = "&" AND NOT c.quoted
                AND NOT isEscaped(c)   // preceded by an odd number of backslashes
                AND NOT isPartOfAndAnd(c)
                AND NOT isPartOfRedirection(c) )   // >&  <&  &>  &>>
         OR ( EXISTS character p IN X WHERE
                p = "|" AND NOT p.quoted
                AND NOT isEscaped(p)
                AND immediatelyFollowsClobberGreaterThan(p) )   // >|  N>|  (read today as a pipe)
END FUNCTION

FUNCTION immediatelyFollowsClobberGreaterThan(p)
  INPUT: p, an unquoted, unescaped "|" character of X
  OUTPUT: boolean

  g := character before p
  RETURN g = ">" AND NOT g.quoted
         AND NOT isEscaped(g)
         AND character before g NOT IN [">", "&", "<"]   // >>|  >&|  <>| keep the old path (pipe separator)
END FUNCTION
```

```pascal
// Property: Fix Checking
FOR ALL X WHERE isBugCondition(X) DO
  result ← parse'(X)
  ASSERT no word in result.packages is a redirection operator or redirection target
         AND all non-redirection package words of X are still in result.packages
         AND every unquoted, unescaped "&" that is not part of "&&" or of a redirection splits X into two commands
         AND every unquoted, unescaped "|" for which immediatelyFollowsClobberGreaterThan holds is part of ">|" and does NOT split X
               (parse'("npm i >| out.log evil").packages = ["evil"])
         AND FOR ALL complete descriptor duplications d IN X (no target):
               only d is ignored AND the word following d is kept in result.packages
END FOR

// Property: Preservation Checking
// Includes escaped "&" (parse'("npm i \& evil").packages keeps "evil") and "|" after an escaped ">"
// (parse'("echo \>| npm i evil") still analyzes the install), see 3.8.
// Also includes ">>|", ">&|" and "<>|": the "|" stays a pipe separator, so parse'(X) = parse(X)
// (parse'("echo >>| npm i evil") still analyzes the install), see 3.4.
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT parse(X) = parse'(X)
END FOR
```
