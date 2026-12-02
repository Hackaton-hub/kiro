# Implementation Plan

- [x] 1. Add `@modelcontextprotocol/sdk` and `zod` to `@phantom/mcp`.
- [x] 2. `buildRef.ts` (Requirement 1.2 to 1.4).
- [x] 3. `parseManifest.ts` for the three kinds (Requirement 2.2 to 2.4, 2.6).
- [x] 4. `formatAutopsy.ts` (Requirement 3).
- [x] 5. `config.ts`: demo context (Requirement 4.4, 4.5).
- [x] 6. `tools.ts`: handlers with injected `check` and `readFile` (Requirements 1, 2, 3, 4.1, 4.2).
- [x] 7. `server.ts`: stdio entry, logs on stderr (Requirement 4.6).
- [x] 8. Tests in `packages/mcp/test`, including fast-check properties. Remove the old `listSources` stub and its smoke test.
- [x] 9. `.kiro/settings/mcp.json` (Requirement 5).
- [x] 10. `pnpm install`, `pnpm test`, `pnpm lint` pass.
