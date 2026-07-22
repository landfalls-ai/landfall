// @situ/simulation — the LocalStack-backed scenario engine + telemetry simulator
// and eval assertions (feature 002). Dev/CI-only; never shipped in a prod path.
//
// The scenario engine, simulator, deterministic runner and golden-scenario evals
// land in US3/US4. This barrel is intentionally minimal for now.

/** Ordered phases every scenario progresses through (data-model.md). */
export type ScenarioPhase = 'baseline' | 'fault' | 'recovery';

/** The ordered phase progression a scenario runner replays. */
export const SCENARIO_PHASES: readonly ScenarioPhase[] = [
  'baseline',
  'fault',
  'recovery',
] as const;
