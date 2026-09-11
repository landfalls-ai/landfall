// @landfall/triggers — multi-source trigger normalization + similar-incident
// retrieval + paging drafts (feature 011). Pure TS: every provider alert maps to
// one canonical trigger, similarity is a deterministic ranking, and paging is a
// draft sent only through feature-009's approval-gated dry-run egress.
export * from './types';
// pluggable-core US4 (research.md R17): the `TriggerProvider` port and the
// pipeline's `NormalizedTrigger` shape. Implementations live in core-api.
export * from './provider';
export * from './normalize';
export * from './pagerduty';
export * from './github';
export * from './sentry';
export * from './similarity';
export * from './page';
// 20260824-otel-collector (US3): Alertmanager's own severity-label mapper.
export * from './alertmanager';
// Landfall Edge US8: Slack's INBOUND interactivity surface — signature
// verification and payload parsing only. Nothing here opens an incident;
// `TriggerSource` deliberately still carries no Slack (spec.md FR-056's
// item-3 note, and `slack.ts`'s own header).
export * from './slack';
// 20260904-090804 (alert dedup and recovery): the backlog cleanup's pure planning half.
export * from './duplicate-alerts';
// 641-cortex-xdr-integration: severity mapping + the hmac-sha256 signature
// verification for Cortex XDR's own signed webhook deliveries (M4/M5).
export * from './cortex-xdr';
