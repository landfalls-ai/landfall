// remediation.service.ts — the approval-gated remediation executor (feature 007).
//
// ONE gated path for both war-room- and edge-originated proposals. Execution
// re-derives state from the timeline and applies the pure guard (human approval
// bound to the current version, at-most-once, adapter exists) BEFORE invoking any
// write adapter. The only registered adapter is the dry-run SimulationWriteAdapter
// — no real production writes here. Every transition is event-sourced.
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import {
  approvedEvent,
  canExecute,
  executedEvent,
  executingEvent,
  failedEvent,
  proposedEvent,
  reduceAll,
  reduceRemediation,
  REMEDIATION_EVENT_TYPES,
  selectAdapter,
  SimulationWriteAdapter,
  type RemediationApprovalOverride,
  type ProposalInput,
  type RemediationEvent,
  type WriteAdapter,
} from '@landfall/remediation';
import { isAdmitted, projectClaims, type VettingEvent } from '@landfall/vetting';
import { projectTracks, type ProvenanceRef, type RemediationTrackKind } from '@landfall/dual-track';
import { AppConfigService } from '@landfall/config';
import { AnalyticsService } from '../analytics/analytics.service';
import { IncidentsService } from '../incidents/incidents.service';
import { AwsRemediationAdapter } from './aws-remediation-adapter';

/** feature 027: optional dual-track metadata carried on a `remediation.proposed` event. */
export interface TrackMeta {
  track?: RemediationTrackKind;
  kind?: 'action' | 'none';
  provenance?: ProvenanceRef[];
  insufficientEvidence?: boolean;
  temporary?: boolean;
  blastRadius?: string;
  undo?: string;
  followUpMitigationId?: string;
  rootCause?: string;
  rootCauseConfidence?: number;
  rootCauseUndetermined?: boolean;
  stableFix?: string;
}

/**
 * Feature 027's dual-track tag, read off the proposal's own event payload
 * (feature 102). `'other'` covers the feature-007 single-track path that
 * predates 027 and carries no tag at all.
 *
 * Read here rather than accepted from the caller because the browser used to
 * supply it from the event it happened to be rendering, which meant the value
 * depended on the UI's state rather than on the proposal.
 */
function trackOf(
  events: RemediationEvent[],
  remediationId: string,
): 'fast-stabilization' | 'production-mitigation' | 'other' {
  const proposed = events.find(
    (e) => e.type.endsWith('remediation.proposed') && e.payload?.['remediationId'] === remediationId,
  );
  const raw = proposed?.payload?.['track'];
  return raw === 'fast-stabilization' || raw === 'production-mitigation' ? raw : 'other';
}

@Injectable()
export class RemediationService {
  // Registered write adapters, tried in order (first that `supports` the action
  // wins). The AWS adapter executes real AWS SDK calls against the CONFIGURED
  // endpoint — LocalStack in dev/CI (demo creds, no production effect); it reaches
  // real AWS only if an operator points the endpoint at prod with real creds.
  // The SimulationWriteAdapter is the always-available dry-run fallback for action
  // types no real adapter supports. Both run ONLY after the human approval gate.
  private readonly adapters: WriteAdapter[];

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly analytics: AnalyticsService,
  ) {
    this.adapters = [
      new AwsRemediationAdapter({ ...this.config.aws, allowProd: this.config.remediationAllowProd }),
      new SimulationWriteAdapter(),
    ];
  }

  async propose(slug: string, incidentId: string, humanActorId: string, input: ProposalInput & TrackMeta) {
    const remediationId = `rem-${randomUUID()}`;
    const ev = proposedEvent(remediationId, { ...input, humanActorId }, new Date().toISOString());
    // feature 027: carry the optional `track` tag + track metadata through the SAME
    // `remediation.proposed` event. The 007 reducer/guard ignore the extra fields,
    // so approve/execute stay unchanged; the dual-track projection reads the tag.
    if (input.track) {
      ev.payload.track = input.track;
      ev.payload.kind = input.kind ?? 'action';
      if (input.provenance) ev.payload.provenance = input.provenance;
      if (input.insufficientEvidence !== undefined) ev.payload.insufficientEvidence = input.insufficientEvidence;
      if (input.temporary !== undefined) ev.payload.temporary = input.temporary;
      if (input.blastRadius !== undefined) ev.payload.blastRadius = input.blastRadius;
      if (input.undo !== undefined) ev.payload.undo = input.undo;
      if (input.followUpMitigationId !== undefined) ev.payload.followUpMitigationId = input.followUpMitigationId;
      if (input.rootCause !== undefined) ev.payload.rootCause = input.rootCause;
      if (input.rootCauseConfidence !== undefined) ev.payload.rootCauseConfidence = input.rootCauseConfidence;
      if (input.rootCauseUndetermined !== undefined) ev.payload.rootCauseUndetermined = input.rootCauseUndetermined;
      if (input.stableFix !== undefined) ev.payload.stableFix = input.stableFix;
    }
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { remediationId, version: String(ev.payload.version), status: 'proposed' as const, track: input.track };
  }

  /**
   * Feature 20260818 (incident-lifecycle-workflows), senior-review finding M7:
   * `propose()` unconditionally stamps `humanActorId` into the payload AND
   * appends via `appendEvent`, which records `actorType: 'human'` — neither
   * is correct for a proposal a configured workflow step creates automatically.
   * This mirrors `propose()` exactly except: (1) it does NOT force a
   * `humanActorId` onto the payload (a workflow-originated proposal was not
   * proposed by any human), and (2) it appends via `appendSystemEvent`
   * (`actorType: 'system'`), the same human/system split
   * `IncidentsService.appendEvent`/`appendSystemEvent` already draws for
   * every other system-originated timeline entry in this codebase. The
   * caller is expected to pass `origin: 'workflow'` on `input` — this method
   * does not hardcode that, so it stays reusable for any future non-human
   * proposer, not workflow-specific by name.
   */
  async proposeAsSystem(
    slug: string,
    incidentId: string,
    systemActorId: string,
    input: ProposalInput,
  ) {
    const remediationId = `rem-${randomUUID()}`;
    const ev = proposedEvent(remediationId, input, new Date().toISOString());
    await this.appendAsSystem(slug, incidentId, ev.type, ev.payload, systemActorId);
    return { remediationId, version: String(ev.payload.version), status: 'proposed' as const };
  }

  /** feature 027: the two-track projection (fast-stabilization + production-mitigation),
   * read-only; frozen once the incident is closed (FR-011). */
  async tracks(slug: string, incidentId: string) {
    const events = await this.events(slug, incidentId);
    return projectTracks(events, await this.isIncidentOpen(slug, incidentId));
  }

  /**
   * HUMAN approval, bound to a specific version (the controller only admits
   * human sessions).
   *
   * Feature 20260812-010632 (US2, T026/T027): the corroboration gate.
   * Incident #27's central failure — a 50%-confidence, zero-finding hypothesis
   * approved and "executed" as a production mitigation 2m40s after it was
   * raised, with no second opinion — is closed here, not by inventing a new
   * threshold but by reading the ALREADY-REAL admission bar `libs/vetting`
   * ships for exactly this purpose (FR-020: reuse, never a parallel model).
   * Scoped to `production-mitigation` proposals only (spec's Out-of-Scope:
   * fast-stabilization/other tracks are unaffected).
   *
   * A `production-mitigation` `kind:'action'` proposal citing a hypothesis
   * (`provenance[].sourceType === 'hypothesis'`, redirected by T023's
   * structural staging to the staged CLAIM's own seq) may not be approved
   * unless that claim is `admitted` — UNLESS a human supplies `override`,
   * which is recorded as an ADDITIVE, PER-APPROVAL-ONLY field on this same
   * `remediation.approved` event (never a new event type, never state that
   * outlives this one approval — 2026-08-12 clarification, research.md D9).
   * The controller rejects an override attempt from a non-human (API-key/M2M)
   * credential before this method is ever reached (Constitution Principle V).
   */
  async approve(slug: string, incidentId: string, humanActorId: string, remediationId: string, version: string, override?: { reason: string }) {
    const events = await this.events(slug, incidentId);
    const state = reduceRemediation(remediationId, events);
    if (!state) throw new NotFoundException(`remediation ${remediationId} not found`);
    if (version && version !== state.version) {
      throw new BadRequestException('approval version does not match the current proposal');
    }

    let overridePayload: RemediationApprovalOverride | undefined;
    if (trackOf(events, remediationId) === 'production-mitigation' && state.actionType && state.actionType !== 'none') {
      const gate = this.checkCorroborationGate(events, remediationId, version || state.version);
      if (!gate.admitted) {
        if (!override) {
          throw new BadRequestException({ error: 'remediation_not_admitted', shortfall: gate.shortfallText });
        }
        const reason = override.reason?.trim();
        if (!reason) {
          throw new BadRequestException({ error: 'override_reason_required' });
        }
        // Per-approval-only: this value is attached to THIS approvedEvent only —
        // it is never read back to authorize a LATER approval (data-model.md §4).
        overridePayload = { actorId: humanActorId, unmetBar: gate.shortfallText, reason };
      }
    }

    const ev = approvedEvent(remediationId, state.version, humanActorId, new Date().toISOString(), overridePayload);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);

    // Feature 102 (US2/US4). Emitted AFTER the approval is durably appended, so
    // a rejected version mismatch is not counted as an approval — the browser
    // call site this replaces fired on click, before the request was even sent.
    //
    // Both properties are now read rather than written as literals: the track
    // comes off the proposal's own event payload instead of off whatever a
    // button happened to be rendering, and `dry_run` reflects the deployment's
    // actual execution posture instead of the hardcoded `true` the browser sent.
    this.analytics.capture(humanActorId, 'agent_action.approved', {
      track: trackOf(events, remediationId),
      dry_run: !this.config.remediationAllowProd,
    });

    return { remediationId, status: 'approved' as const };
  }

  /** Gated execution. Re-derives state; on guard-pass invokes the adapter (dry-run). */
  async execute(slug: string, incidentId: string, executor: string, remediationId: string) {
    const state = reduceRemediation(remediationId, await this.events(slug, incidentId));
    if (!state) throw new NotFoundException(`remediation ${remediationId} not found`);
    const adapter = selectAdapter(this.adapters, state.actionType);
    const decision = canExecute(state, adapter !== undefined);
    if (!decision.ok) {
      // guard rejection: nothing runs, no state change — return the reason
      return { remediationId, status: 'rejected' as const, reason: decision.reason };
    }
    const now = () => new Date().toISOString();
    const startEv = executingEvent(remediationId, state.version, adapter!.id, executor, now());
    await this.append(slug, incidentId, startEv.type, startEv.payload, executor);
    const tenantId = await this.resolveTenantId(slug);
    try {
      const result = await adapter!.execute(
        { actionType: state.actionType, params: {}, description: '' },
        { tenantId, incidentId, executor },
      );
      if (result.ok) {
        const ev = executedEvent(remediationId, state.version, adapter!.id, result, executor, now());
        await this.append(slug, incidentId, ev.type, ev.payload, executor);
        return { remediationId, status: 'executed' as const, simulated: result.simulated, output: result.output };
      }
      const fe = failedEvent(remediationId, state.version, result.error ?? 'adapter reported failure', executor, now());
      await this.append(slug, incidentId, fe.type, fe.payload, executor);
      return { remediationId, status: 'failed' as const, reason: result.error };
    } catch (e) {
      const fe = failedEvent(remediationId, state.version, (e as Error).message, executor, now());
      await this.append(slug, incidentId, fe.type, fe.payload, executor);
      return { remediationId, status: 'failed' as const, reason: (e as Error).message };
    }
  }

  async list(slug: string, incidentId: string) {
    const events = await this.events(slug, incidentId);
    // feature 027: attach each proposal's `track` tag (from its proposed event) to
    // the reduced state so the list groups by track without changing the reducer.
    const trackById = new Map<string, RemediationTrackKind>();
    for (const e of events) {
      if (e.type !== REMEDIATION_EVENT_TYPES.proposed) continue;
      const rid = String((e.payload ?? {}).remediationId ?? '');
      const tr = (e.payload ?? {}).track;
      if (rid && (tr === 'fast-stabilization' || tr === 'production-mitigation')) trackById.set(rid, tr);
    }
    const items = reduceAll(events).map((s) => ({ ...s, track: trackById.get(s.remediationId) }));
    return { items };
  }

  // ---- internals ----

  /**
   * T026: does the proposal currently identified by `remediationId`+`version`
   * cite a hypothesis/claim that is genuinely admitted? Mirrors
   * `libs/incident-sim`'s A1 assertion exactly (same provenance-resolution
   * logic, same `isAdmitted` call) so the harness's verdict and this gate's
   * live behavior can never silently diverge.
   *
   * `gateEnabled: true` is forced regardless of this tenant's 034 context-
   * filter rollout flag (`ADMISSION_GATE_ENABLED`/the tenant setting read
   * elsewhere via `AdmissionGateService.effectiveGate()`). That flag exists so
   * an operator can roll out HIDING staged claims from agent context gradually
   * without breaking anything — when it is off, `projectClaims` intentionally
   * pass-throughs every claim as `admitted` (`claims.ts`'s own "INVARIANT 15"
   * comment). Reading that same flag here would mean this gate — a hard
   * safety invariant on production writes, not a UX rollout switch — silently
   * enforces NOTHING in any tenant that hasn't separately opted into 034's
   * context-filtering rollout. Confirmed live: this deployment's default is
   * gate-off, so an ungated read here would have let incident #27 recur even
   * after this feature shipped. The two concerns are deliberately decoupled.
   */
  private checkCorroborationGate(
    events: RemediationEvent[],
    remediationId: string,
    version: string,
  ): { admitted: boolean; shortfallText: string } {
    const proposal = [...events]
      .filter((e) => e.type === REMEDIATION_EVENT_TYPES.proposed && e.payload?.['remediationId'] === remediationId && e.payload?.['version'] === version)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
      .at(-1);
    if (!proposal) return { admitted: true, shortfallText: '' }; // nothing to gate on — defensive, should not happen post reduceRemediation

    const provenance = (proposal.payload?.['provenance'] as Array<{ sourceType?: string; sourceSeq?: number }> | undefined) ?? [];
    const causalRef = provenance.find((p) => p.sourceType === 'hypothesis' || p.sourceType === 'finding');
    if (!causalRef || causalRef.sourceSeq === undefined) return { admitted: true, shortfallText: '' }; // no causal-class citation to check

    const claims = projectClaims(events as unknown as VettingEvent[], { gateEnabled: true });
    if (isAdmitted(claims, causalRef.sourceSeq)) return { admitted: true, shortfallText: '' };

    const claim = claims.claims.find((c) => c.seq === causalRef.sourceSeq);
    const shortfallText = claim?.outcome?.shortfall?.text
      ?? `no claim has been staged for the cited hypothesis (seq ${causalRef.sourceSeq}) yet — nothing to admit`;
    return { admitted: false, shortfallText };
  }

  private async isIncidentOpen(slug: string, incidentId: string): Promise<boolean> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { status?: string | null } };
      const s = String(res?.state?.status ?? 'open').toLowerCase();
      return s !== 'closed' && s !== 'resolved';
    } catch {
      return false; // unknown incident → treat as frozen (no refresh)
    }
  }

  private async events(slug: string, incidentId: string): Promise<RemediationEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType as 'human' | 'system' | undefined, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append remediation event after retries');
  }

  /** Feature 20260818 (incident-lifecycle-workflows) — same retry-on-conflict
   * shape as {@link append}, the only difference being `appendSystemEvent`
   * instead of `appendEvent`, so the resulting timeline entry is stamped
   * `actorType: 'system'` rather than `'human'`. */
  private async appendAsSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, systemActorId: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, systemActorId);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append remediation event after retries');
  }
}
