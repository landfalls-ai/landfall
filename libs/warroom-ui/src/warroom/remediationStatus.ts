// remediationStatus.ts — #1034: which lifecycle stage a proposed remediation
// is currently in, folded from the timeline. Pure + exported so it is
// unit-testable without a socket or a chat feed — the same reasoning
// vettingRealtime.ts's header gives for pulling this kind of mapping out of a
// component: a plain `Array.prototype.find` inline in a switch case is not
// something a unit test can reach.
//
// remediation.proposed's OWN version, not the LATEST one on record, decides
// what a given proposal bubble shows: a re-proposal (a new version, same
// remediationId — feature 007's supersession) must show its own fresh
// "Approve" again, never inherit an older version's "already executed" state.
import type { IncidentEvent } from '../api/incidents';

/** `applied-externally` is the only live stage (suggest-only remediation,
 * 20260903-223324); the others fold historical timelines only. */
export type RemediationStage = 'approved' | 'executing' | 'executed' | 'failed' | 'applied-externally';

export interface RemediationStatus {
  version: string;
  stage: RemediationStage;
}

/**
 * Feature 20260817-095429 (FR-018): a human's record that a proposal was
 * applied OUTSIDE the room's approve-and-run path (Landfall 51's monitor fix
 * went through the Datadog CLI while the room kept saying "awaiting human
 * approval"). Keyed by the proposal event's seq (`payload.sourceSeq`), which
 * works for edge proposals, agent proposals and promoted remediations alike.
 * Repeat records for one source collapse to the first.
 */
export interface AppliedExternally {
  /** Who RECORDED it (the server-stamped name). Not necessarily who applied
   * it, so it renders as "recorded by". */
  by: string;
  /** What the person did (2026-09-28). Absent on a record made before the
   * inline form existed, which carried only a note. */
  action?: string;
  note?: string;
  at?: string;
  /** seq of the `remediation.applied-externally` event itself. */
  seq: number;
}

export function deriveAppliedExternally(events: IncidentEvent[]): Map<number, AppliedExternally> {
  const out = new Map<number, AppliedExternally>();
  for (const e of events) {
    if (e.type !== 'remediation.applied-externally') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const src = p.sourceSeq;
    if (typeof src !== 'number' || out.has(src) || e.seq == null) continue;
    out.set(src, {
      by: typeof p.displayName === 'string' && p.displayName ? p.displayName : 'a member',
      action: typeof p.action === 'string' && p.action ? p.action : undefined,
      note: typeof p.note === 'string' && p.note ? p.note : undefined,
      at: e.occurredAt,
      seq: e.seq,
    });
  }
  return out;
}

/** remediationId -> the status of its MOST RECENT lifecycle event on the timeline. */
export function deriveRemediationStatus(events: IncidentEvent[]): Map<string, RemediationStatus> {
  const status = new Map<string, RemediationStatus>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const remediationId = typeof p.remediationId === 'string' ? p.remediationId : null;
    if (!remediationId) continue;
    const version = typeof p.version === 'string' ? p.version : '';
    switch (e.type) {
      case 'remediation.approved':
        status.set(remediationId, { version, stage: 'approved' });
        break;
      case 'remediation.executing':
        status.set(remediationId, { version, stage: 'executing' });
        break;
      case 'remediation.executed':
        status.set(remediationId, { version, stage: 'executed' });
        break;
      case 'remediation.failed':
        status.set(remediationId, { version, stage: 'failed' });
        break;
      case 'remediation.applied-externally':
        // Only reachable here when the record itself names a remediationId
        // (a promoted proposal); edge/agent proposals are keyed by sourceSeq
        // in deriveAppliedExternally().
        status.set(remediationId, { version, stage: 'applied-externally' });
        break;
      default:
        break;
    }
  }
  return status;
}
