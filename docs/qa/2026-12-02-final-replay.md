# QA replay 2026-12-02 (final, after #79 to #83)

Run by the qa-replay agent in Kiro IDE on 2026-12-02. `date +%F` failed under PowerShell, so the date was added by hand.

Commit: ad94686 · Branch: main

| # | Step | Result | Proof |
|---|---|---|---|
| 1 | Install | pass | `pnpm install --frozen-lockfile` · "Lockfile is up to date, resolution step is skipped" |
| 2 | Lint | pass | `pnpm lint` · `tsc -p tsconfig.json --noEmit`, exit code 0 |
| 3 | Tests | pass | `pnpm test` · "Test Files  96 passed (96)", "Tests  1324 passed (1324)" |
| 4 | Web build | pass | `pnpm --filter @phantom/web build` · "✓ built in 306ms" |
| 5 | No remote URL in the build | fail | grep `https?://` in `apps/web/dist` · see failures below |
| 6 | Demo verdicts | pass | All 6 fixtures present in `demo/verdicts/`. `pnpm exec vitest run apps/web/test/verdictView.test.ts apps/web/test/demoStore.test.ts apps/web/test/render.test.ts` · "Tests  55 passed (55)" |
| 7 | I6, demo mode makes no network call | pass | `pnpm exec vitest run apps/web/test/demoMode.test.ts` · "Tests  1 passed (1)" |
| 8 | I8, proof is mandatory | pass | `pnpm exec vitest run packages/core/test/judge.property.test.ts apps/web/test/demoStore.test.ts` · "Tests  37 passed (37)" |
| 9 | The Eye | pass | `pnpm exec vitest run packages/core/test/eye.test.ts packages/core/test/eye.property.test.ts packages/core/test/eye.archive.test.ts packages/core/test/eye.archive.property.test.ts` · "Tests  133 passed (133)" |
| 10 | I7, malformed archive | pass | `pnpm exec vitest run packages/core/test/eye.archive.property.test.ts` (names "team invariant I7") · "Tests  7 passed (7)" |
| 11 | CLI | pass | `pnpm exec vitest run packages/cli/test/check.test.ts` · "Tests  42 passed (42)" |
| 12 | `/api/check` | pass | `pnpm exec vitest run api/_lib/handleCheck.test.ts api/_lib/handleCheck.property.test.ts api/_lib/engine/engine.test.ts api/_lib/apiSafety.test.ts` · "Tests  35 passed (35)" |

## Failures to fix
1. Step 5 · `apps/web/dist/assets/index-DmPHLBTJ.js` contains `https?://` strings (the only file with matches; `dist/index.html` has none):
   - `http://www.w3.org/2000/svg` in the SVG helper (`const wt="http://www.w3.org/2000/svg"`). Likely a namespace, not a request.
   - `https://developers.openai.com/api/docs/models/gpt-oss-120b` in the bundled demo evidence (`source` field of the `training cutoff` evidence). This is displayed data, not a request. The grep reported 7 matches on the single minified line. Beyond the two URLs above, the other matches were not individually listed.
   - Suggested next action: decide whether the rule accepts the SVG namespace and evidence source URLs in demo data. If not, build the namespace from a non-URL string and store evidence sources without the scheme.
2. Date step · `date +%F` fails under PowerShell. Suggested next action: run the agent from a shell where `date +%F` works, or allow `Get-Date -Format yyyy-MM-dd`.

## Not available yet
- None.

