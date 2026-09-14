// Agent definition ("Beacon") — feature 20260819 (Org-Editable Agent
// Definitions). Read is member-level (mirrors postmortem's read gate); write
// is admin-gated (mirrors admission.ts's tenant-policy administration shape).
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface AgentDefinitionView {
  defaultInstructions: string;
  hardRules: string;
  orgInstructions: string | null;
}

export async function getAgentDefinition(slug: string): Promise<AgentDefinitionView> {
  return fetchJson(`${orgPath(slug)}/agent-definition`);
}

export async function putAgentDefinition(slug: string, orgInstructions: string | null): Promise<AgentDefinitionView> {
  return fetchJson(`${orgPath(slug)}/agent-definition`, { method: 'PUT', body: { orgInstructions } });
}
