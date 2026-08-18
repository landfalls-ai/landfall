// context-driver.token.ts — the CXI DI seam (feature 117, research.md R7).
// Bound in edge.module.ts via resolve-context-driver.ts's useFactory: the
// default (CONTEXT_DRIVER unset or 'postgres') resolves to PostgresContextDriver
// directly, byte-identical to CXI-1's original compile-time-only wiring;
// CONTEXT_DRIVER=grpc resolves to GrpcContextDriver.connect(CXI_ENDPOINT)
// instead (CXI-2, feature 118, research.md R10) — real runtime selection,
// which legitimately superseded CXI-1's own FR-014 ("no runtime driver
// selection in this feature"; that constraint was CXI-1-scoped, not
// permanent — see room-state-exclusivity.structural.spec.ts's header for the
// same supersession recorded on the structural-test side). A test needing
// InMemoryContextDriver still uses NestJS's `overrideProvider(CONTEXT_DRIVER)`
// in its own TestingModule — InMemoryContextDriver is never a candidate this
// factory can return in production.
export const CONTEXT_DRIVER = Symbol('CONTEXT_DRIVER');
