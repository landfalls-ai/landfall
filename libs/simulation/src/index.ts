// @landfall/simulation — the LocalStack-backed scenario engine + telemetry simulator
// and eval assertions (feature 002). Dev/CI-only; never shipped in a prod path.
//
// US3 (T027–T030): the telemetry simulator writes a scenario's metrics/logs into
// LocalStack, the deterministic runner advances baseline → fault → recovery and
// fires the real trigger gateway, and the canonical `cloudfront-5xx` scenario
// reproduces PRODUCT_PLAN §13.

/** Ordered phases every scenario progresses through (data-model.md). */
export type ScenarioPhase = 'baseline' | 'fault' | 'recovery';

/** The ordered phase progression a scenario runner replays. */
export const SCENARIO_PHASES: readonly ScenarioPhase[] = [
  'baseline',
  'fault',
  'recovery',
] as const;

export * from './clock';
export * from './rng';
export * from './model';
export * from './simulator';
export * from './runner';
export * from './scenarios';
export * from './evals';
export * from './demo-incidents';
export * from './ctf';
// Namespaced: the demo's generic names (MIN, LogEvent, MetricPoint...) stay out of the root.
export * as webEdgeDemo from './web-edge-demo';
// The Demo sandbox's scenario catalog and kit (feature 20261002-124029-practice-rooms).
export * as practice from './practice';
