// state-machine.ts — PURE fold of a remediation's timeline events into its
// current state (feature 007). Reconstructable (Constitution IV). Since
// 20260903-223324 (suggest-only remediation) the only live transition is
// proposed → applied-externally; the approved/executing/executed/failed cases
// stay so timelines recorded before it keep folding to their historical status.

import { REMEDIATION_EVENT_TYPES, type RemediationEvent, type RemediationOrigin, type RemediationState, type AdapterResult } from './types';

/** Whether an applied-externally record's `sourceSeq` names a proposal other
 * than the one the state currently describes. Unknown on either side → no. */
function namesEarlierVersion(sourceSeq: unknown, currentSeq: number | undefined): boolean {
  return typeof sourceSeq === 'number' && typeof currentSeq === 'number' && sourceSeq !== currentSeq;
}

/** Reduce all events for ONE remediationId into its state. Returns undefined if no proposal seen. */
export function reduceRemediation(remediationId: string, events: RemediationEvent[]): RemediationState | undefined {
  let state: RemediationState | undefined;
  // Seq of the proposal `state` currently describes (2026-09-28).
  let currentSeq: number | undefined;
  for (const e of events) {
    const p = e.payload ?? {};
    if (String(p.remediationId ?? '') !== remediationId) continue;
    switch (e.type) {
      case REMEDIATION_EVENT_TYPES.proposed:
        currentSeq = e.seq;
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
      case REMEDIATION_EVENT_TYPES.appliedExternally:
        // 2026-09-28: a Beacon lane keeps one remediationId across versions, so
        // a record naming an EARLIER version's seq (`sourceSeq`) is about a
        // suggestion a re-proposal replaced, not the current one. The append
        // route refuses those now; this keeps an older timeline that holds one
        // from marking the current version applied. A record or proposal with
        // no seq still folds as before.
        if (state && !namesEarlierVersion(p.sourceSeq, currentSeq)) {
          state.status = 'applied-externally';
          state.appliedExternally = {
            by: typeof p.displayName === 'string' ? p.displayName : undefined,
            at: typeof p.at === 'string' ? p.at : e.occurredAt,
            note: typeof p.note === 'string' ? p.note : undefined,
            sourceSeq: typeof p.sourceSeq === 'number' ? p.sourceSeq : undefined,
          };
        }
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
