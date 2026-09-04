// edge-staging.service.ts — feature 20260904-095747 (main-context integrity),
// decision D1: an external agent's finding or hypothesis is PROPOSED to the
// main context through the same admission write path a human proposal uses,
// instead of walking around the gate.
//
// WHY A SERVICE OF ITS OWN, RESOLVED LAZILY. `AdmissionService` depends on
// `ParticipantActorService`, which depends on `EdgeService` (the agent grant
// is the edge module's fact). Injecting `AdmissionService` into `EdgeService`
// would close that ring at the class level, on top of the module-level ring
// `edge.module.ts` already works around by providing the participant and gate
// services directly. So `EdgeService` calls THIS service, which resolves
// `AdmissionService` through `ModuleRef` at call time — the precedent is
// `incidents.controller.ts`, which resolves its edge-side collaborators the
// same way for the same reason.
//
// WHAT IT DOES NOT DO. It never throws into the contribution: the edge event
// is already appended and stamped `gated: true` before this runs, so a staging
// failure leaves the row HIDDEN (the safe side), not ungated. A closed
// engagement is not an error either — an agent may still note things on a
// resolved room; there is simply nothing left to propose to.
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { AdmissionService } from '../vetting/admission.service';
import { ADMISSION_SERVICE } from '../vetting/injection-tokens';

export interface StageContributionInput {
  slug: string;
  incidentId: string;
  humanActorId: string;
  agentInstanceId: string;
  kind: 'finding' | 'hypothesis';
  /** The edge event's seq — the claim's provenance points at it. */
  edgeSeq: number;
  statement: string;
  /** The agent's STATED confidence, carried as a signal, never a vote. */
  confidence?: number;
}

export type StageContributionResult =
  | { staged: true; claimSeq: number; reused: boolean }
  | { staged: false; reason: 'closed' | 'empty' | 'failed' };

/** The class an edge contribution is proposed as. Fixed by kind on purpose:
 * agents do not choose their bar (spec Assumptions). */
export function classForContribution(kind: 'finding' | 'hypothesis'): 'observation' | 'causal' {
  return kind === 'finding' ? 'observation' : 'causal';
}

@Injectable()
export class EdgeStagingService {
  private readonly logger = new Logger(EdgeStagingService.name);
  /** Counted, never silent (analysis remediation A1): a staging failure is a
   * FR-001 gap the operator should see in telemetry. */
  private failures = 0;

  constructor(private readonly moduleRef: ModuleRef) {}

  get failureCount(): number {
    return this.failures;
  }

  async stageContribution(input: StageContributionInput): Promise<StageContributionResult> {
    const statement = String(input.statement ?? '').trim();
    if (!statement) return { staged: false, reason: 'empty' };
    try {
      const admission = this.moduleRef.get<AdmissionService>(ADMISSION_SERVICE, { strict: false });
      const out = await admission.stage(input.slug, input.incidentId, input.humanActorId, {
        claimClass: classForContribution(input.kind),
        statement,
        provenance: [{ sourceType: input.kind, sourceSeq: input.edgeSeq, quote: statement.slice(0, 280) }],
        ...(typeof input.confidence === 'number' && Number.isFinite(input.confidence) ? { confidence: input.confidence } : {}),
        agentInstanceId: input.agentInstanceId,
        reuseIfStaged: true,
      });
      return { staged: true, claimSeq: out.claimSeq, reused: out.reused === true };
    } catch (err) {
      const e = err as { status?: number; message?: string };
      // `AdmissionService.stage` answers 409 to a closed engagement.
      if (e?.status === 409) return { staged: false, reason: 'closed' };
      this.failures += 1;
      this.logger.warn(
        `edge staging failed slug=${input.slug} incident=${input.incidentId} edgeSeq=${input.edgeSeq} kind=${input.kind} (failures=${this.failures}): ${e?.message ?? String(err)}`,
      );
      return { staged: false, reason: 'failed' };
    }
  }
}
