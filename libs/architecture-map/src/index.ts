// @landfall/architecture-map — the pure, framework-free core of the
// Architecture Map (specs/20260825-architecture-map/). No NestJS, no
// database: the match/conflict/deletion algorithm (data-model.md §7), the
// upload policy (research.md R2), the storage key layout (research.md R1),
// and the read-time relevance adapter (data-model.md §6) are all pure
// functions here, exhaustively unit-testable offline — mirroring
// @landfall/org-memory's own split between this package and
// apps/core-api/src/architecture-map/'s NestJS wiring.

export * from './types';
export * from './matching';
export * from './policy';
export * from './storage-key';
export * from './relevance-adapter';
export * from './impact';
export * from './profile';
export * from './impact-reports';
export * from './slo-evidence';
export * from './catalog-checks';
export * from './incident-inputs';
export * from './business-updates';
export * from './business-extraction';
export * from './ports';
