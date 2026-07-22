// state-machine.ts — PURE fold of a remediation's timeline events into its
// current state (feature 007). Reconstructable (Constitution IV); the executor
// re-derives state here before applying the guard, so the gate cannot be bypassed
// by client-supplied state.

import { REMEDIATION_EVENT_TYPES, type RemediationEvent, type RemediationOrigin, type RemediationState, type AdapterResult } from './types';

/** Reduce all events for ONE remediationId into its state. Returns undefined if no proposal seen. */
export function reduceRemediation(remediationId: string, events: RemediationEvent[]): RemediationState | undefined {
  let state: RemediationState | undefined;
  for (const e of events) {
    const p = e.payload ?? {};
    if (String(p.remediationId ?? '') !== remediationId) continue;
    switch (e.type) {
      case REMEDIATION_EVENT_TYPES.proposed:
        state = {
          remediationId,
          version: String(p.version ?? ''),
          status: 'proposed',
          origin: (String(p.origin ?? 'war-room') as RemediationOrigin),
          proposer: { humanActorId: p.humanActorId as string | undefined, agentInstanceId: p.agentInstanceId as string | undefined },
          actionType: String(p.actionType ?? ''),
          approvedByHuman: false,
          executed: false,
        };
        break;
      case REMEDIATION_EVENT_TYPES.approved:
        if (state) {
          // approval only counts if made by a HUMAN actor (INV-2) — the append
          // path stamps actorType; a non-human approval is ignored by the guard.
          const human = e.actorType !== 'system';
          state.approvedByHuman = human;
          state.approvedVersion = String(p.version ?? '');
          state.approvedBy = String(p.approvedBy ?? '');
          if (human && state.approvedVersion === state.version) state.status = 'approved';
        }
        break;
      case REMEDIATION_EVENT_TYPES.executing:
        if (state) state.status = 'executing';
        break;
      case REMEDIATION_EVENT_TYPES.executed:
        if (state) {
          state.status = 'executed';
          state.executed = true;
          state.result = { ok: true, simulated: Boolean(p.simulated), output: p.output as string | undefined };
        }
        break;
      case REMEDIATION_EVENT_TYPES.failed:
        if (state) {
          state.status = 'failed';
          // a failed attempt still consumes the execution (needs a fresh approval to retry)
          state.executed = true;
          state.result = { ok: false, simulated: false, error: p.reason as string | undefined } as AdapterResult;
        }
        break;
      default:
        break;
    }
  }
  return state;
}

/** Project every remediation in a timeline. */
export function reduceAll(events: RemediationEvent[]): RemediationState[] {
  const ids = new Set<string>();
  for (const e of events) {
    if (e.type === REMEDIATION_EVENT_TYPES.proposed) ids.add(String((e.payload ?? {}).remediationId ?? ''));
  }
  const out: RemediationState[] = [];
  for (const id of ids) { const s = reduceRemediation(id, events); if (s) out.push(s); }
  return out;
}
