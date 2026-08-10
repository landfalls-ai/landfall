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
import type { IncidentEvent } from '../../api';

export type RemediationStage = 'approved' | 'executing' | 'executed' | 'failed';

export interface RemediationStatus {
  version: string;
  stage: RemediationStage;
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
      default:
        break;
    }
  }
  return status;
}
