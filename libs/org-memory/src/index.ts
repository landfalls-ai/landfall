// @landfall/org-memory — the pure, framework-free core of Org Memory
// (feature 054, specs/054-org-memory/). No NestJS, no database, no NATS: the
// admission-label decision (FR-002), the conflict test (FR-011), the downgrade
// question (FR-015), the relevance match (R7), and the summary fold (FR-017)
// are all pure functions here, exhaustively unit-testable offline.
//
// `apps/core-api/src/org-memory/` wires this core onto the platform's existing
// admission/quarantine chokepoint (`@landfall/vetting`, `@landfall/mcp-gateway`),
// the event-sourced `org_memory_events`/`org_memory_entries` tables, and NATS.

export * from './types';

export { buildMemoryWrites, contentDiffers } from './extraction';
export { computeTags, matchRelevantEntries, fuseRankings, CANDIDATE_POOL } from './relevance';
export type { EmbeddingProvider } from './embedding';
export { isSourceClaimStillAdmitted } from './downgrade';
export { deriveSubject, type DerivedSubject, type SubjectSourceEvent } from './subject';
export { computeOrgMemorySummary } from './summary';
export { nextStatus } from './state-machine';
// specs/20261002-second-brain-learning-cycle: the pure core of the learning
// pass (validation of a draft, the deterministic fallback, the merge rules,
// derived maturity, stage timings).
export * from './learning';
export { evidenceRefKey, foldEvidence, markWithdrawn, parseEvidence, previousTextFor, supportingIncidentIds, unionEvidence } from './evidence';
export { isSyntheticRoom } from './synthetic';
export * from './similarity';

// pluggable-core Phase 2 (research.md R15): the MemoryStore / MemoryRetriever
// ports, their tokens and error taxonomy, the shared admission guard, the
// fused-ranking helper every retriever uses, and the in-memory pair. The
// conformance suite is deliberately NOT re-exported here (it uses Jest
// globals); import it from `@landfall/org-memory/conformance`.
export * from './ports';
export { rankEntries } from './ranking';
export { withAdmissionGuard, type IsAdmitted } from './admission-guard';
export { InMemoryMemoryStore } from './in-memory/store';
export { InMemoryMemoryRetriever } from './in-memory/retriever';
