// Deterministic scenario runner (feature 002, US3, T028).
//
// Advances a scenario through baseline → fault → recovery. It is a pure function
// of (scenario, seed, clock): timestamps come from the injected clock and all
// jitter from the seeded RNG — there is NO `Date.now()` / `Math.random()` in the
// runner or scenario logic, so a re-run with the same inputs writes identical
// observable telemetry (SC-008, FR-017).
//
// At the fault phase (`fireTrigger`), the runner posts a CloudWatch-alarm-shaped
// payload to the REAL trigger gateway (FR-016) and captures the created
// incident. Step control (`advanceTo`) lets tests/demos pause between phases.

import { ManualClock, type Clock } from '../clock';
import { createRng } from '../rng';
import type {
  PhaseSpec,
  Scenario,
  ScenarioPhaseName,
  ScenarioRunResult,
  PhaseWindow,
  TriggerFireResult,
} from '../model';
import type { TelemetrySimulator } from '../simulator/telemetry-simulator';
import type { TriggerGateway } from './trigger-gateway';

/** Collaborators the runner drives. */
export interface RunnerDeps {
  simulator: TelemetrySimulator;
  /** Required only if a phase sets `fireTrigger`. */
  triggerGateway?: TriggerGateway;
}

/** Per-run knobs. Defaults keep a run fully deterministic. */
export interface RunOptions {
  /** Seed for the jitter RNG (default 1). */
  seed?: number;
  /** Clock the run derives every timestamp from (default: 40 min before now). */
  clock?: Clock;
}

/** Internal per-run state, set by `begin()` and stepped by `advanceTo()`. */
interface RunState {
  scenario: Scenario;
  seed: number;
  clock: Clock;
  rng: ReturnType<typeof createRng>;
  nextIndex: number;
  windows: Partial<Record<ScenarioPhaseName, PhaseWindow>>;
  incident?: TriggerFireResult;
}

export class ScenarioRunner {
  private state?: RunState;

  constructor(private readonly deps: RunnerDeps) {}

  /** Initialise a run without materialising any phase yet. */
  begin(scenario: Scenario, opts: RunOptions = {}): void {
    const seed = opts.seed ?? 1;
    this.state = {
      scenario,
      seed,
      clock: opts.clock ?? new ManualClock(Date.now() - 40 * 60_000),
      rng: createRng(seed),
      nextIndex: 0,
      windows: {},
    };
  }

  /**
   * Run phases in order up to and including the named phase. Requires `begin()`.
   * Idempotent per phase — never re-runs an already-applied phase.
   */
  async advanceTo(phaseName: ScenarioPhaseName): Promise<void> {
    const state = this.requireState();
    const target = state.scenario.phases.findIndex((p) => p.name === phaseName);
    if (target < 0) {
      throw new Error(`Unknown phase: ${phaseName}`);
    }
    while (state.nextIndex <= target) {
      await this.applyNext(state);
    }
  }

  /** Run the whole scenario (all phases) and return the result. */
  async run(scenario: Scenario, opts: RunOptions = {}): Promise<ScenarioRunResult> {
    this.begin(scenario, opts);
    const state = this.requireState();
    while (state.nextIndex < state.scenario.phases.length) {
      await this.applyNext(state);
    }
    return this.result();
  }

  /** Snapshot the result of the run so far. */
  result(): ScenarioRunResult {
    const state = this.requireState();
    return {
      scenarioKey: state.scenario.key,
      seed: state.seed,
      entity: state.scenario.entity,
      windows: state.windows as Record<ScenarioPhaseName, PhaseWindow>,
      incident: state.incident,
    };
  }

  /** Apply the next un-run phase and advance the clock past it. */
  private async applyNext(state: RunState): Promise<void> {
    const phase: PhaseSpec = state.scenario.phases[state.nextIndex];
    const startMs = state.clock.now();

    await this.deps.simulator.applyPhase(phase, startMs, state.rng);

    if (phase.fireTrigger) {
      if (!this.deps.triggerGateway) {
        throw new Error('fireTrigger requires a triggerGateway dependency');
      }
      state.incident = await this.deps.triggerGateway.fire(phase.fireTrigger.payload);
    }

    const endMs = startMs + phase.durationMs;
    state.windows[phase.name] = {
      startMs,
      endMs,
      from: new Date(startMs).toISOString(),
      to: new Date(endMs).toISOString(),
    };
    state.clock.advance(phase.durationMs);
    state.nextIndex += 1;
  }

  private requireState(): RunState {
    if (!this.state) {
      throw new Error('ScenarioRunner: call begin() or run() first');
    }
    return this.state;
  }
}
