// runner.port.ts — the WorkflowRunner port (pluggable-core T118, research R24,
// contracts/phase-3-ports.md). Its one operation is EXACTLY the surface
// `WorkflowStepRunnerService.runStage` has today; no durable engine is adopted
// in this feature. The port exists so a Temporal or Inngest evaluation is one
// resolver arm away, and `start` / `signal` / `status` are what a durable
// runner would add, recorded here rather than declared as members.
import type { LifecycleStage } from './workflow-config.types';

export interface WorkflowRunnerCapabilities {
  /** True when a stage run survives a process restart (no shipped runner does). */
  durable: boolean;
}

export interface WorkflowRunner {
  readonly name: string;
  capabilities(): WorkflowRunnerCapabilities;
  /** Run every enabled, matching step configured for `stage` on this one incident. */
  runStage(slug: string, incidentId: string, stage: LifecycleStage): Promise<void>;
}

/** Nest injection token for the one bound runner per process (WORKFLOW_RUNNER). */
export const WORKFLOW_RUNNER = Symbol('WORKFLOW_RUNNER');
