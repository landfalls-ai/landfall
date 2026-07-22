// adapter.ts — the WriteAdapter port (feature 007). This is the ONLY boundary that
// performs a change. Write capability is segregated from the read plugins and is
// never under agent/model control; adapters are credential-proxied + scoped by the
// caller. In this feature the only registered adapter is the dry-run simulation
// one; real adapters (AWS/k8s/…) implement this same interface but require
// explicit human-configured credentials (a later, creds-gated increment).

import type { AdapterResult } from './types';

export interface RemediationAction {
  actionType: string;
  params: Record<string, unknown>;
  description: string;
}

export interface AdapterContext {
  tenantId: string;
  incidentId: string;
  executor: string;
}

export interface WriteAdapter {
  readonly id: string;
  supports(actionType: string): boolean;
  execute(action: RemediationAction, ctx: AdapterContext): Promise<AdapterResult>;
}

/** Pick the first registered adapter that supports the action type (or undefined). */
export function selectAdapter(adapters: WriteAdapter[], actionType: string): WriteAdapter | undefined {
  return adapters.find((a) => a.supports(actionType));
}
