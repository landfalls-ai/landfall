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
