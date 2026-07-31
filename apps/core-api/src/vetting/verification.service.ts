// verification.service.ts — the PLATFORM's own re-resolution of a claim's data
// descriptor (feature 034, T016).
//
// This service exists to keep invariant 1 intact for the one auto-admission
// carve-out. The rule the brief demands is:
//
//     an agent's ASSERTION of verifiability is worth nothing;
//     only the platform re-resolving the descriptor itself counts.
//
// So the `claim.verified` event is appended HERE, by this service, attributed to
// the verification service — NEVER to the agent that asserted the claim
// (research.md D6). An agent cannot reach this code path with a fabricated
// result: it can only ask for a descriptor to be re-resolved, and what comes
// back is whatever the credential-proxied read actually returns.
//
// The read goes through the existing read-only, credential-proxied signals path
// (feature 002/022) — no new egress, no new credentials, and the same guardrails
// every other telemetry read already passes through.
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CLAIM_EVENT_TYPES, verifiedEvent, type VettingEvent } from '@landfall/vetting';
import { IncidentsService } from '../incidents/incidents.service';
import { SignalsService } from '../signals/signals.service';
import { buildLiveDataPorts } from '../diagnosis/live-data';

const VERIFICATION_ACTOR = 'verification-service';

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly signals: SignalsService,
  ) {}

  /**
   * Re-resolve the claim's attached descriptor and append the resulting
   * `claim.verified { outcome, descriptorRef, detail }`.
   *
   * A `failed` outcome is recorded just as loudly as a success — it is a
   * NEGATIVE contribution that drops a claim off the `reproduced` rung and, for
   * an auto-admitted observation, demotes it back to staging. Silence on failure
   * would let a claim keep an admission it can no longer justify.
   */
  async verify(slug: string, incidentId: string, claimSeq: number): Promise<{ ok: true; outcome: 'succeeded' | 'failed'; detail: string }> {
    if (!Number.isFinite(claimSeq)) throw new BadRequestException('claimSeq required');
    const tl = await this.timeline(slug, incidentId);
    const staged = tl.find((e) => e.seq === claimSeq && e.type === CLAIM_EVENT_TYPES.staged);
    if (!staged) throw new NotFoundException(`no claim at seq ${claimSeq}`);

    const descriptorRef = String((staged.payload ?? {})['descriptorRef'] ?? '');
    if (!descriptorRef) {
      throw new BadRequestException('this claim has no descriptorRef to re-resolve — attach one, then verify');
    }

    let outcome: 'succeeded' | 'failed' = 'failed';
    let detail = '';
    try {
      const tenant = await this.signals.resolveTenant(slug, VERIFICATION_ACTOR);
      const raw = await buildLiveDataPorts(this.signals, tenant, incidentId).query(null, { resource: descriptorRef });
      const err = (raw as { error?: unknown } | null)?.error;
      if (err) {
        detail = `descriptor did not resolve: ${String(err).slice(0, 200)}`;
      } else {
        outcome = 'succeeded';
        detail = summarize(raw);
      }
    } catch (e) {
      detail = `re-resolution failed: ${(e as Error).message.slice(0, 200)}`;
    }

    const ev = verifiedEvent({ claimSeq, outcome, descriptorRef, detail }, new Date().toISOString());
    await this.appendSystem(slug, incidentId, ev.type, ev.payload);
    return { ok: true, outcome, detail };
  }

  private async timeline(slug: string, incidentId: string): Promise<VettingEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      actorType: (e.actorType as 'human' | 'system' | undefined) ?? undefined,
      actorId: e.actorId ?? undefined,
      occurredAt: e.occurredAt ?? undefined,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
  }

  private async appendSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, VERIFICATION_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`could not append ${type} after retries`);
  }
}

/** A short, bounded machine summary of what was re-resolved. Untrusted display
 * data — it is never an instruction, and it is never rendered as authority. */
function summarize(raw: unknown): string {
  if (Array.isArray(raw)) return `re-resolved ${raw.length} row(s)`;
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    for (const key of ['datapoints', 'values', 'events', 'results', 'series']) {
      const v = o[key];
      if (Array.isArray(v)) return `re-resolved ${v.length} ${key}`;
    }
    return `re-resolved ${Object.keys(o).length} field(s)`;
  }
  return 're-resolved against the source';
}
