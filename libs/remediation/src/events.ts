// events.ts — the proposal event builder + the proposal version hash (feature
// 007). The approved/executing/executed/failed builders were removed with the
// approve-and-execute lane (20260903-223324 suggest-only remediation); those
// event types are still READ by the reducer for timelines that predate it.

import { REMEDIATION_EVENT_TYPES, type ProposalInput } from './types';

export interface BuiltEvent {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Stable version of a proposal's SEMANTIC content (actionType + params +
 * description). A re-proposal with different content gets a new version, which
 * is how the dual-track projection tells a revision from a repeat (FR-006).
 * Deterministic (sorted keys), no timestamp.
 */
export function versionOf(input: Pick<ProposalInput, 'actionType' | 'params' | 'description'>): string {
  const canonical = JSON.stringify({
    actionType: input.actionType,
    description: input.description,
    params: sortKeys(input.params ?? {}),
  });
  // small deterministic non-crypto hash (djb2) — sufficient for content binding
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v${h.toString(16)}`;
}

function sortKeys(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o).sort()) out[k] = o[k];
  return out;
}

export function proposedEvent(remediationId: string, input: ProposalInput, at: string): BuiltEvent {
  return {
    type: REMEDIATION_EVENT_TYPES.proposed,
    payload: {
      remediationId,
      version: versionOf(input),
      actionType: input.actionType,
      params: input.params ?? {},
      description: input.description,
      dryRunPreview: input.dryRunPreview,
      origin: input.origin ?? 'war-room',
      humanActorId: input.humanActorId,
      agentInstanceId: input.agentInstanceId,
      at,
    },
  };
}
