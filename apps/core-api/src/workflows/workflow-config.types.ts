// workflow-config.types.ts — feature 20260818 (incident-lifecycle-workflows).
// The tenant-configuration shape stored in Organization.workflowConfig (a plain
// mutable JSON column, same precedent as admissionPolicy/ssoConfig — tenant
// CONFIGURATION, not incident-timeline truth) plus the event vocabulary a
// workflow step's outcome is posted with. See
// specs/20260818-235255-incident-lifecycle-workflows/data-model.md.
import type { LifecycleStage } from '../incidents/incident-events';

export type { LifecycleStage };

/** One org's full workflow configuration. `stages` is a partial record — an
 * org that has only configured Converge has no key for the other three. */
export interface WorkflowConfig {
  stages: Partial<Record<LifecycleStage, StageConfig | LandfallStageConfig>>;
}

export interface StageConfig {
  querySteps: QueryStepConfig[];
  actionSteps: ActionStepConfig[];
}

/** A read/query step: automatically queries a connected, agent-readable
 * integration when its stage is reached and its (optional) trigger-source
 * scope matches. `operation` is validated against the target plugin's own
 * live `operations()` list at save time — never a hardcoded operation list
 * this feature invents (research.md R5/M6). */
export interface QueryStepConfig {
  id: string;
  integrationId: string;
  operation: string;
  params?: Record<string, unknown>;
  triggerSourceScope?: string;
  enabled: boolean;
}

/** An action step: proposes (never executes unattended) a remediation action
 * through the existing approval-gated pipeline. No adapter today can
 * distinguish a real "ticketing" actionType from any other — see
 * data-model.md's corrected Validation section — so this always renders as
 * unavailable in the settings UI until a real write adapter for the type
 * exists (FR-013). */
export interface ActionStepConfig {
  id: string;
  integrationId: string;
  actionType: string;
  triggerSourceScope?: string;
  enabled: boolean;
}

/** Landfall's stage config additionally carries the postmortem-prompt flag.
 * The org-memory half of User Story 4 is deliberately NOT a field here — it's
 * always-on, informational UI copy, since org-memory extraction already runs
 * on incident close regardless of this feature (FR-012, research.md R3). */
export interface LandfallStageConfig extends StageConfig {
  postmortemPrompt: boolean;
}

export function isLandfallStageConfig(
  config: StageConfig | LandfallStageConfig,
): config is LandfallStageConfig {
  return 'postmortemPrompt' in config;
}

/** The event type a query step's outcome is posted to the incident timeline
 * with — deliberately distinct from agent.finding/edge.finding so this
 * feature's additions don't silently change what those two counters already
 * mean to their existing consumers (senior review S10). */
export const WORKFLOW_FINDING_EVENT_TYPE = 'workflow.finding';

export interface WorkflowFindingPayload {
  stage: LifecycleStage;
  stepId: string;
  integrationId: string;
  operation: string;
  result?: unknown;
  error?: string;
  unavailable?: boolean;
}

/** The idempotency marker WorkflowStepRunnerService appends before running a
 * stage's steps, mirroring OrgMemoryExtractionService's own
 * started/completed OCC-claim pattern (senior review S2). */
export const WORKFLOW_STEPS_STARTED_EVENT_TYPE = 'workflow.steps.started';

/** The system actor id stamped on every workflow-originated timeline entry —
 * mirrors the `system:extraction` convention org-memory extraction already
 * uses for its own system-originated events. */
export const WORKFLOW_SYSTEM_ACTOR = 'system:workflow';
