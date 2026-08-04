// @landfall/org-metrics — pure MTTR/MTTA + incident aggregates for the org dashboard
// (feature 019). Read-only folds over the event-sourced incident timeline; no store,
// no mutation, no telemetry normalization (status/severity values pass through raw).
export * from './types';
export * from './metrics';
export * from './exclusion';
