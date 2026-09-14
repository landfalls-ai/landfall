// Workflow configuration (feature 20260818, incident-lifecycle-workflows):
// per-org, per-stage step configuration. Mirrors integrations.ts's shape.
import { fetchJson, orgPath } from '@landfall/warroom-ui';
import type { LifecycleStage } from '@landfall/warroom-ui/src/api/incidents';

export type { LifecycleStage };

export interface QueryStepConfig {
  id: string;
  integrationId: string;
  operation: string;
  params?: Record<string, unknown>;
  triggerSourceScope?: string;
  enabled: boolean;
}

export interface ActionStepConfig {
  id: string;
  integrationId: string;
  actionType: string;
  triggerSourceScope?: string;
  enabled: boolean;
}

export interface StageConfig {
  querySteps: QueryStepConfig[];
  actionSteps: ActionStepConfig[];
}

export interface LandfallStageConfig extends StageConfig {
  postmortemPrompt: boolean;
}

export interface WorkflowConfig {
  stages: Partial<Record<LifecycleStage, StageConfig | LandfallStageConfig>>;
}

export interface OperationDescriptor {
  operation: string;
  description: string;
}

function workflowConfigPath(slug: string): string {
  return `${orgPath(slug)}/workflow-config`;
}

export async function getWorkflowConfig(slug: string): Promise<WorkflowConfig> {
  return fetchJson(workflowConfigPath(slug));
}

export async function putWorkflowConfig(slug: string, config: WorkflowConfig): Promise<WorkflowConfig> {
  return fetchJson(workflowConfigPath(slug), { method: 'PUT', body: config });
}

/** The query-step operation picker's data source — a target integration's
 * live operations (senior review M6), never a hardcoded list. */
export async function getWorkflowOperations(slug: string, integrationId: string): Promise<OperationDescriptor[]> {
  const r = await fetchJson<{ operations: OperationDescriptor[] }>(
    `${workflowConfigPath(slug)}/operations?integrationId=${encodeURIComponent(integrationId)}`,
  );
  return r.operations;
}
