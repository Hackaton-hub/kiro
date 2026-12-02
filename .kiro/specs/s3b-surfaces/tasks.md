# Implementation Plan

- [x] 1. Allowlist module in `packages/core/src/allowlist/allowlist.ts`, applied in `check()` (Requirement 1).
- [x] 2. Document the rule in `docs/judge-rules.md` (Requirement 1.9).
- [x] 3. Tests: `packages/core/test/allowlist.test.ts` and `allowlist.property.test.ts`.
- [x] 4. Move `parseManifest.ts` to core, export it, update MCP imports (Requirement 2.8).
- [x] 5. `packages/cli/src/scan.ts` and the `scan` dispatch in `index.ts` (Requirement 2).
- [x] 6. Tests: `packages/cli/test/scan.test.ts` and `scan.property.test.ts`.
- [x] 7. `manifestHook.ts` and `.kiro/hooks/phantom-manifest.json` (Requirement 3).
- [x] 8. Tests: `packages/cli/test/manifestHook.test.ts`.
- [x] 9. `.kiro/steering/phantom-guard.md` and the README (Requirement 4).
- [x] 10. `pnpm install`, `pnpm test`, `pnpm lint` pass.
