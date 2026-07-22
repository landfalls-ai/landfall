// Injected clock (feature 002, US3 — deterministic scenario runner).
//
// The runner and telemetry simulator derive EVERY timestamp from an injected
// clock rather than the wall clock, so a scenario run is replayable: the same
// starting instant yields identical metric/log timestamps (SC-008, FR-017).
// There is no `Date.now()` / `Math.random()` in the runner or scenario logic.

/** A steppable clock. `now()` is epoch-ms; `advance(ms)` moves it forward. */
export interface Clock {
  now(): number;
  advance(ms: number): void;
}

/**
 * A manual, steppable clock seeded with an explicit start instant. The runner
 * advances it phase-by-phase; nothing reads the real wall clock, so two runs
 * started at the same instant produce byte-identical timelines.
 */
export class ManualClock implements Clock {
  private t: number;

  constructor(startMs: number) {
    this.t = startMs;
  }

  now(): number {
    return this.t;
  }

  advance(ms: number): void {
    this.t += ms;
  }
}
