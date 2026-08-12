// events.ts — timeline event builders + the proposal version hash (feature 007).

import { REMEDIATION_EVENT_TYPES, type AdapterResult, type ProposalInput } from './types';

export interface BuiltEvent {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Stable version of a proposal's SEMANTIC content (actionType + params +
 * description). An approval binds to this version, so changing the action after
 * approval invalidates it (FR-006). Deterministic (sorted keys), no timestamp.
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

/**
 * Feature 20260812-010632 (US2, T003): the corroboration-gate override is an
 * ADDITIVE, optional field on this same event — never a new sibling event type
 * (research.md D9). An override is, structurally, still an approval; its mere
 * presence/absence is what makes it "distinguishable from a corroborated
 * approval on every surface that displays it" (FR-018), with zero new
 * event-type handling required anywhere state is folded from the timeline.
 *
 * Per-approval-only (2026-08-12 clarification): this field grants no state
 * that outlives this one event — it is never read back to authorize a LATER
 * approval. `approve()` itself does not yet populate this field; wiring the
 * actual gate + override precondition is Phase 4 (US2(a), T026/T027), a
 * separate, deliberately-sequenced change to the production approval path.
 */
export interface RemediationApprovalOverride {
  /** The human who invoked the override — never an agent instance id (Constitution Principle V). */
  actorId: string;
  /** The exact admission shortfall that was overridden, e.g. "1/2 corroborators, no member corroborator". */
  unmetBar: string;
  /** Free-text, required, non-empty justification (FR-018). */
  reason: string;
}

export function approvedEvent(
  remediationId: string,
  version: string,
  approvedBy: string,
  at: string,
  override?: RemediationApprovalOverride,
): BuiltEvent {
  const payload: Record<string, unknown> = { remediationId, version, approvedBy, at };
  if (override) payload.override = override;
  return { type: REMEDIATION_EVENT_TYPES.approved, payload };
}

export function executingEvent(remediationId: string, version: string, adapterId: string, executor: string, at: string): BuiltEvent {
  return { type: REMEDIATION_EVENT_TYPES.executing, payload: { remediationId, version, adapterId, executor, at } };
}

export function executedEvent(remediationId: string, version: string, adapterId: string, result: AdapterResult, executor: string, at: string): BuiltEvent {
  return { type: REMEDIATION_EVENT_TYPES.executed, payload: { remediationId, version, adapterId, simulated: result.simulated, output: result.output ?? '', executor, at } };
}

export function failedEvent(remediationId: string, version: string, reason: string, executor: string, at: string): BuiltEvent {
  return { type: REMEDIATION_EVENT_TYPES.failed, payload: { remediationId, version, reason, executor, at } };
}
