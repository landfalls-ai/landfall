// @landfall/triggers — multi-source trigger normalization + similar-incident
// retrieval + paging drafts (feature 011). Pure TS: every provider alert maps to
// one canonical trigger, similarity is a deterministic ranking, and paging is a
// draft sent only through feature-009's approval-gated dry-run egress.
export * from './types';
export * from './normalize';
export * from './pagerduty';
export * from './github';
export * from './sentry';
export * from './similarity';
export * from './page';
// 20260824-otel-collector (US3): Alertmanager's own severity-label mapper.
export * from './alertmanager';
