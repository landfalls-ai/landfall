// context-driver.token.ts — the CXI-1 DI seam (feature 117, research.md R7).
// Bound in edge.module.ts directly to PostgresContextDriver — a compile-time
// constant, NOT an environment-variable-selected value (FR-014: no runtime
// driver selection in this feature). A test needing InMemoryContextDriver
// uses NestJS's `overrideProvider(CONTEXT_DRIVER)` in its own TestingModule,
// never a production code path.
export const CONTEXT_DRIVER = Symbol('CONTEXT_DRIVER');
