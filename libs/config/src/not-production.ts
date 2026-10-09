// not-production.ts — the one rule every in-memory port implementation shares
// (pluggable-core T002, contracts/plugin-contract.md §5).
//
// Mirrors `libs/cxi/src/in-memory-driver.ts`'s constructor guard: an in-memory
// implementation exists for tests and local runs, and must never be the thing a
// production process resolves. Throwing here at construction time means a
// misconfigured selector (`KV_STORE=memory` on a production box) fails startup
// with a clear message instead of silently serving from process memory.

export class NotProductionError extends Error {
  constructor(what: string) {
    super(`${what} must never be used in production (pluggable-core contract §5)`);
    this.name = 'NotProductionError';
  }
}

export function assertNotProduction(what: string, nodeEnv: string | undefined = process.env.NODE_ENV): void {
  if (nodeEnv === 'production') throw new NotProductionError(what);
}
