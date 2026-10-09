// remediation.service.ts — remediation SUGGESTIONS (feature 007, redefined by
// 20260903-223324 suggest-only remediation; constitution v2.0.0, Principle V).
//
// ONE path for war-room-, edge- and workflow-originated suggestions: a proposal is
// appended to the timeline and read back through the pure reducer. Landfall never
// approves or runs a remediation — a human applies it outside Landfall and records
// that with the human-only `remediation.applied-externally` event (the generic
// incident append route; see libs/contracts HUMAN_ONLY_EVENT_TYPES). The approve/
// execute lane, its write adapters and its corroboration gate were removed here;
// the historical approved/executed/failed events they produced still fold in the
// reducer so old timelines keep their status.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  proposedEvent,
  reduceAll,
  REMEDIATION_EVENT_TYPES,
  type ProposalInput,
  type RemediationEvent,
} from '@landfall/remediation';
import { projectTracks, type ProvenanceRef, type RemediationTrackKind } from '@landfall/dual-track';
import { IncidentsService } from '../incidents/incidents.service';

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

@Injectable()
export class RemediationService {
  constructor(private readonly incidents: IncidentsService) {}

  async propose(slug: string, incidentId: string, humanActorId: string, input: ProposalInput & TrackMeta) {
    const remediationId = `rem-${randomUUID()}`;
    const ev = proposedEvent(remediationId, { ...input, humanActorId }, new Date().toISOString());
    // feature 027: carry the optional `track` tag + track metadata through the SAME
    // `remediation.proposed` event. The 007 reducer ignores the extra fields; the
    // dual-track projection reads the tag.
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
    if (!tl) throw new NotFoundException(`incident ${incidentId} not found`);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType as 'human' | 'system' | undefined, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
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
