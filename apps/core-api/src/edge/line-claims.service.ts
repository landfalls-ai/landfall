// line-claims.service.ts — exclusive ownership of a line of investigation
// (Landfall Edge T051/T052/T220; `data-model.md` §5, FR-007/FR-029).
//
// A LineClaim answers "who is chasing this, so I do not chase it too". It is the
// difference between six investigators and six duplicated investigations, and it
// is what US1 AS5 means by "existing ownership claims are presented before any
// unconfirmed hypotheses".
//
// ⚠️ FR-029'S ARBITRATION IS OPTIMISTIC CONCURRENCY, AND NO NEW LOCKING
// PRIMITIVE. The shape is lifted from `EdgeShareService.consume`, which already
// enforces single-use join tickets exactly this way: re-read the timeline,
// compute the next free `seq`, append at it, and let the database's
// `UNIQUE(incident_id, seq)` decide the race. The loser's append trips a 409, it
// re-reads, finds the winner's `line.claimed` and returns a LOSING OUTCOME —
// **not an error**. FR-029 requires that BOTH parties are informed, and a 409
// thrown at the loser tells them only that something went wrong, not that
// somebody else now owns the line they were about to duplicate.
//
// ⚠️ T220 — AN ABANDONED CLAIM RELEASES OFF THE HEARTBEAT LEASE, AND OFF
// NOTHING ELSE. When an investigator's laptop sleeps, their VPN drops or their
// tab closes, their claim would otherwise block the line forever. The rule
// (Clarifications 2026-08-31 follow-up; FR-029) is that it auto-releases when
// their PRESENCE HEARTBEAT LEASE expires — the *same* signal FR-030's quorum
// denominator consumes, exposed once by `JoinedHumansService.leaseExpiries`.
//
// THE THINGS THIS FILE DELIBERATELY DOES NOT HAVE, each because it would be a
// SECOND liveness rule that can disagree with the first:
//
//   • no claim TTL;
//   • no claim-specific timer;
//   • no grace period;
//   • no second presence check of its own.
//
// One mechanism, two consequences — out of the majority denominator, and the
// claims released — is the entire content of the decision. Two thresholds is a
// quorum bug and a stuck-claim bug at the same time, which is precisely the
// drift `quorum.ts`'s own extraction exists to prevent.
//
// AND ONCE RELEASED, THE LINE IS ORDINARY. No returning-owner priority, no
// reservation window. A resuming investigator claims again through the same
// arbitration path as anybody else and may lose the race, which is correct: a
// rule protecting a returning claimant would itself be the divergent second
// liveness mechanism this reuse exists to avoid.
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  LINE_EVENT_TYPES,
  heldLines,
  linesHeldBy,
  projectLineClaims,
  projectRuledOutLines,
  type EdgeTimelineEvent,
  type LineClaimEntry,
} from '@landfall/edge-consolidation';
import type { ActorRef } from '@landfall/edge-consolidation';

import { IncidentsService } from '../incidents/incidents.service';
import { redactDecisionText } from './capture-redaction';
import { edgeSpan } from './edge-telemetry';
import { JoinedHumansService, type LeaseExpiry } from './joined-humans.service';

/**
 * THE `lineKey` NORMALIZATION RULE (Landfall Edge T110; FR-029, FR-031).
 *
 * ⚠️ THIS FUNCTION IS WHAT "WORKING A CONTRADICTED LINE" MEANS. FR-031 requires
 * a verdict reach *"any participant working a contradicted line"* as an
 * INTERRUPTION — the loudest thing this product does — and FR-029 arbitrates
 * exclusivity ON this key. Both questions reduce to "are these two strings the
 * same line?", and that question needs a deterministic answer computed in one
 * place, because the two ways of getting it wrong are both bad and neither is
 * visible:
 *
 *   • too NARROW (raw string equality) and `cloudfront/origin` and
 *     `cloudfront/origin/` are two different lines — so two people work one line
 *     each believing nobody holds it, and a rejected proposal on one never
 *     reaches the person holding the other;
 *   • too WIDE (prefix or fuzzy matching) and ruling out `cloudfront`
 *     interrupts everybody holding anything beneath it, spending FR-020's
 *     interrupt budget on people whose line was not contradicted at all.
 *
 * ⚠️ SO MATCHING IS EXACT EQUALITY **AFTER** NORMALIZATION — never fuzzy, never a
 * prefix match, never a similarity score. The normalization is deliberately tiny
 * and total:
 *
 *   1. trim and lowercase — `LineKeySchema` already refuses uppercase and
 *      whitespace at the HTTP boundary, so this is for the callers that do not
 *      come through it (a proposal `subject` folded out of an older payload, a
 *      test, a future importer). Normalizing here rather than trusting the
 *      schema makes the rule true of the DATA rather than of one route;
 *   2. collapse a run of separators to the first of them — `a//b` → `a/b`;
 *   3. strip leading and trailing separators — `a/b/` → `a/b`.
 *
 * An empty result is returned AS EMPTY rather than defaulted: an unusable key
 * must surface as a refusal at the boundary, not as a silent claim on a line
 * named `""` that every other empty key then collides with.
 */
export function normalizeLineKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/([._:/-])[._:/-]+/g, '$1')
    .replace(/^[._:/-]+|[._:/-]+$/g, '');
}

/**
 * Do these two keys name the same line of investigation?
 *
 * The ONE predicate FR-031's targeting and FR-029's exclusivity both use. Named
 * rather than written as `a === b` at two call sites, because the day somebody
 * decides a proposal's `subject` should match a line more loosely, this is the
 * function they have to change — and the header above is where the reason not to
 * is written down.
 */
export function isSameLine(a: string, b: string): boolean {
  const left = normalizeLineKey(a);
  return left !== '' && left === normalizeLineKey(b);
}

/** The outcome of a claim attempt. FR-029: exactly one succeeds, and losing is a
 * normal outcome carrying the winner's identity — never an error. */
export interface ClaimOutcome {
  outcome: 'claimed' | 'lost';
  lineKey: string;
  /** Present on `lost`: who holds it, by DISPLAY NAME. Never a raw actor id —
   * `libs/vetting/src/appendix.ts`'s rule, and the reason the holder's name is
   * stamped onto the `line.claimed` payload at write time. */
  heldBy?: { displayName: string; kind: string };
  claimId?: string;
  seq: number;
}

export interface ReleaseOutcome {
  outcome: 'released' | 'not-held';
  claimId: string;
  seq: number;
}

/** The outcome of ruling a line out. Idempotent: a second rule-out of the same
 * line reports the FIRST one's seq rather than recording a second. */
export interface RuleOutOutcome {
  outcome: 'ruled-out' | 'already-ruled-out';
  claimId: string;
  lineKey: string;
  seq: number;
}

/** How many times to re-read and retry a contended append. Six, the same number
 * `EdgeShareService.consume` uses — enough that a realistic burst of concurrent
 * writers converges, small enough that a genuinely wedged incident surfaces as
 * a 409 instead of hammering. */
const MAX_ATTEMPTS = 6;

@Injectable()
export class LineClaimsService {
  private readonly logger = new Logger(LineClaimsService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly joinedHumans: JoinedHumansService,
  ) {}

  /** Every claim on this incident, for the panel, the frame and the
   * post-incident record's `ownership` section. */
  async list(slug: string, incidentId: string): Promise<LineClaimEntry[]> {
    return projectLineClaims(await this.timeline(slug, incidentId));
  }

  /**
   * Claim a line.
   *
   * ⚠️ `actor` COMES FROM THE VERIFIED SESSION, NEVER THE BODY. `ClaimLineSchema`
   * is `.strict()` and has nowhere to put an actor precisely so that a request
   * naming one is a 400 rather than a request whose identity claim is quietly
   * ignored (`edge-decisions.ts`'s property 1).
   *
   * ⚠️ AN AGENT CANNOT HOLD A LINE (`data-model.md` §5: "holder: ActorRef (human
   * only)"). Enforced HERE, on the write, because this is where identity has
   * been verified — the projection cannot enforce it, since by then the event
   * exists.
   */
  async claim(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    input: { lineKey: string; label: string },
  ): Promise<ClaimOutcome> {
    // T218 — the span carries the NORMALIZED key and the arbitration outcome,
    // never `input.label`: the label is free text a person typed under
    // pressure, and free text is what the redactor exists for
    // (`edge-telemetry.ts`).
    return edgeSpan(
      'edge.line.claim',
      { incidentId, humanActorId: actor.humanActorId, lineKey: normalizeLineKey(input.lineKey) },
      () => this.claimImpl(slug, incidentId, actor, input),
    );
  }

  private async claimImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    input: { lineKey: string; label: string },
  ): Promise<ClaimOutcome> {
    if (actor.kind === 'agent') {
      throw new ConflictException(
        'a line of investigation is owned by a person — an agent contributes to one, it does not hold it',
      );
    }

    // ⚠️ NORMALIZED ONCE, ON THE WRITE, AND STORED NORMALIZED (T110). Doing it
    // on the READ instead would leave the timeline holding two spellings of one
    // line and every future reader — the router's `heldLineKeys`, the frame, the
    // post-incident record — responsible for remembering to normalize. One of
    // them eventually would not, and the symptom would be a claim that silently
    // failed to block a duplicate investigation.
    const lineKey = normalizeLineKey(input.lineKey);
    if (!lineKey) {
      throw new ConflictException('a line claim needs a line key');
    }

    // ⚠️ FR-009'S RULESET ON THE LABEL, AND NOT ON THE KEY. `label` is prose a
    // person typed; `lineKey` is the identifier FR-029's exclusivity and
    // FR-031's targeting match on by exact equality, and a `[redacted]` marker
    // written into one would silently stop a rejected proposal from ever
    // reaching whoever holds the line it contradicts. See
    // `capture-redaction.ts`'s `redactDecisionText` for the full reasoning.
    //
    // Once, BEFORE the retry loop: the redaction is a property of the text, not
    // of an attempt, and re-running it per attempt would make a contended claim
    // pay for it repeatedly for an identical result.
    const label = redactDecisionText('line label', input.label);

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.timeline(slug, incidentId);
      const held = heldLines(timeline).get(lineKey);
      if (held) {
        // ⚠️ THE LOSING OUTCOME, NOT AN ERROR. Reached both by a genuinely
        // concurrent race (the retry below re-enters here after a 409) and by an
        // ordinary late claim on a line somebody already took. The same answer
        // is right for both, and it is the one that tells the caller what to do
        // instead: go help, or pick another line.
        return {
          outcome: 'lost',
          lineKey,
          heldBy: { displayName: held.holder.displayName, kind: held.holder.kind },
          claimId: held.claimId,
          seq: held.claimedAtSeq,
        };
      }

      const claimId = randomUUID();
      try {
        const event = await this.incidents.appendEvent(
          slug,
          incidentId,
          {
            type: LINE_EVENT_TYPES.claimed,
            expectedSeq: nextSeq(timeline),
            payload: {
              claimId,
              lineKey,
              label,
              humanActorId: actor.humanActorId,
              // Stamped at write time, so every downstream reader — the panel,
              // the frame, the post-incident record — renders a name without a
              // second lookup and without ever seeing the id (feature 024).
              displayName: actor.displayName ?? 'Participant',
              kind: actor.kind ?? 'member',
              at: new Date().toISOString(),
            },
          },
          actor.humanActorId,
        );
        return { outcome: 'claimed', lineKey, claimId, seq: event.seq ?? -1 };
      } catch (error) {
        // A concurrent writer took the seq. Re-read: either they claimed this
        // same line — in which case the top of the loop returns the losing
        // outcome — or they wrote something unrelated and this retries cleanly.
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }

    throw new ConflictException('could not record the line claim after retries');
  }

  /** Release a line voluntarily. Authorized to the HOLDER: a line somebody else
   * is working is not yours to hand back. */
  async release(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    claimId: string,
  ): Promise<ReleaseOutcome> {
    return edgeSpan(
      'edge.line.release',
      { incidentId, humanActorId: actor.humanActorId },
      () => this.releaseImpl(slug, incidentId, actor, claimId),
    );
  }

  private async releaseImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    claimId: string,
  ): Promise<ReleaseOutcome> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.timeline(slug, incidentId);
      const claim = projectLineClaims(timeline).find((c) => c.claimId === claimId);
      // Idempotent, and idempotent QUIETLY: releasing an already-released claim
      // is what a retried request looks like, and answering it with an error
      // would make a network blip look like a failure to hand a line back.
      if (!claim || claim.state !== 'held') {
        return { outcome: 'not-held', claimId, seq: claim?.releasedAtSeq ?? -1 };
      }
      if (claim.holder.humanActorId !== actor.humanActorId) {
        throw new ConflictException(
          `that line is held by ${claim.holder.displayName} — ask them to release it, or take it over explicitly`,
        );
      }

      try {
        const event = await this.incidents.appendEvent(
          slug,
          incidentId,
          {
            type: LINE_EVENT_TYPES.released,
            expectedSeq: nextSeq(timeline),
            payload: {
              claimId,
              lineKey: claim.lineKey,
              humanActorId: actor.humanActorId,
              // ⚠️ THE REASON IS NOT COSMETIC — see `line-claims.ts`. The
              // post-incident record has to tell "they handed it over" from
              // "their laptop slept".
              reason: 'voluntary',
              at: new Date().toISOString(),
            },
          },
          actor.humanActorId,
        );
        return { outcome: 'released', claimId, seq: event.seq ?? -1 };
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }

    throw new ConflictException('could not record the line release after retries');
  }

  /**
   * Rule a line OUT — the explicit human "this is a dead end" action (T083;
   * FR-019/FR-023, `data-model.md` §2).
   *
   * ⚠️ RULING OUT IS NOT RELEASING, and this method deliberately does not do
   * both. "This line is a dead end" is a statement about the INVESTIGATION;
   * "I am no longer working it" is a statement about OWNERSHIP. Auto-releasing
   * here would be a SECOND thing that terminates a claim, and this file's header
   * is explicit that a second mechanism able to disagree with the heartbeat
   * lease is a stuck-claim bug and a quorum bug at once. The holder is
   * INTERRUPTED instead (`route.ts`'s `own-line-ruled-out` rung) and decides.
   *
   * ⚠️ ONLY A HUMAN MAY RULE A LINE OUT. Enforced here, on the write, exactly as
   * `claim()` enforces that only a human may hold one — Principle V and FR-026:
   * an agent contributes evidence, it does not close a line of inquiry. An
   * agent-authored rule-out would also be the loudest thing in the product,
   * since it is one of FR-019's four interrupt triggers.
   *
   * ⚠️ IT DOES NOT REQUIRE THE CALLER TO BE THE HOLDER, and that is the point of
   * the interrupt: the person best placed to disprove a line is usually somebody
   * ELSE who found the evidence. `release()` is holder-authorized because handing
   * a line back is the holder's business; concluding it is the room's.
   */
  async ruleOut(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    claimId: string,
    input: { statement: string },
  ): Promise<RuleOutOutcome> {
    // `input.statement` is deliberately absent from the attributes — it is the
    // one field this route exists to carry and it is prose.
    return edgeSpan(
      'edge.line.rule_out',
      { incidentId, humanActorId: actor.humanActorId },
      () => this.ruleOutImpl(slug, incidentId, actor, claimId, input),
    );
  }

  private async ruleOutImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    claimId: string,
    input: { statement: string },
  ): Promise<RuleOutOutcome> {
    if (actor.kind === 'agent') {
      throw new ConflictException(
        'ruling out a line of investigation is a human decision — an agent supplies the evidence for one',
      );
    }

    // FR-009's ruleset, once, before the loop — as in `claimImpl`. This
    // statement is the loudest text in the product: `line.ruled_out` fires
    // `route.ts`'s `own-line-ruled-out` rung, so it is pushed AT people rather
    // than waiting to be read.
    const statement = redactDecisionText('rule-out statement', input.statement);

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.timeline(slug, incidentId);
      const claim = projectLineClaims(timeline).find((c) => c.claimId === claimId);
      if (!claim) {
        throw new NotFoundException(`no such line claim on this incident: ${claimId}`);
      }

      // Idempotent, and idempotent QUIETLY — the same reasoning `release()`
      // records: a retried request is what this looks like, and answering it
      // with an error would make a network blip look like a failure to record a
      // conclusion the room has already reached.
      const already = projectRuledOutLines(timeline).find((r) => r.lineKey === claim.lineKey);
      if (already) {
        return {
          outcome: 'already-ruled-out',
          claimId,
          lineKey: claim.lineKey,
          seq: already.seq,
        };
      }

      try {
        const event = await this.incidents.appendEvent(
          slug,
          incidentId,
          {
            type: LINE_EVENT_TYPES.ruledOut,
            expectedSeq: nextSeq(timeline),
            payload: {
              claimId,
              lineKey: claim.lineKey,
              // The words, not the key. `FrameBrief.disproved` exists so a
              // teammate can stop re-deriving what the room settled, and a bare
              // key settles nothing they can check.
              statement,
              humanActorId: actor.humanActorId,
              displayName: actor.displayName ?? 'Participant',
              kind: actor.kind ?? 'member',
              // `human` here; Phase 6's T102 emits the same event with
              // `proposal-rejected` from a rejecting `proposal.decided`.
              basis: 'human',
              at: new Date().toISOString(),
            },
          },
          actor.humanActorId,
        );
        return { outcome: 'ruled-out', claimId, lineKey: claim.lineKey, seq: event.seq ?? -1 };
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }

    throw new ConflictException('could not record the rule-out after retries');
  }

  /**
   * T220 — release every line held by a human whose heartbeat lease has expired.
   *
   * ⚠️ DRIVEN BY `JoinedHumansService.leaseExpiries` AND BY NOTHING ELSE. That
   * method reports a TRANSITION (was live, is not), computed from the same fold
   * of the same durable timeline the quorum denominator is computed from — so
   * the two consumers can never be looking at different rosters, and this one
   * acts ONCE rather than on every subsequent request that still finds the lease
   * expired.
   *
   * ⚠️ RE-ENTRANT AND IDEMPOTENT BY CONSTRUCTION. A lease that expires twice, or
   * an expiry racing a voluntary release, must not emit two `line.released`
   * events for one claim. It cannot: `linesHeldBy` is recomputed from the
   * timeline inside the loop, so a claim already released is no longer held and
   * is not visited. `projectLineClaims` refuses to re-terminate a terminal claim
   * even if a duplicate event did land, which is the second line of defence.
   *
   * Returns the claims it released, so a caller can tell the room.
   */
  async releaseExpiredClaims(
    slug: string,
    incidentId: string,
    expiries: readonly LeaseExpiry[],
  ): Promise<LineClaimEntry[]> {
    const released: LineClaimEntry[] = [];

    for (const expiry of expiries) {
      // Re-read per expiry, not once up front: each release advances the
      // timeline, and a claim list computed before the first append is stale by
      // the second.
      const timeline = await this.timeline(slug, incidentId);
      for (const claim of linesHeldBy(timeline, expiry.humanActorId)) {
        const done = await this.appendExpiryRelease(slug, incidentId, claim, expiry);
        if (done) released.push(claim);
      }
    }

    return released;
  }

  /**
   * Sweep this incident for expired leases and release what they were holding.
   *
   * The `sinceMs` window is the caller's: it is the last moment this sweep ran,
   * so `leaseExpiries` reports only leases that crossed the line SINCE then.
   * Passing "now minus the TTL" instead would re-report the same expiry on every
   * sweep, which is exactly the act-once property T220 asks for.
   */
  async sweepExpiredClaims(
    slug: string,
    incidentId: string,
    sinceMs: number,
    nowMs: number = Date.now(),
  ): Promise<LineClaimEntry[]> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const expiries = await this.joinedHumans.leaseExpiries(tenantId, incidentId, sinceMs, nowMs);
    if (expiries.length === 0) return [];
    return this.releaseExpiredClaims(slug, incidentId, expiries);
  }

  private async appendExpiryRelease(
    slug: string,
    incidentId: string,
    claim: LineClaimEntry,
    expiry: LeaseExpiry,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.timeline(slug, incidentId);
      const current = projectLineClaims(timeline).find((c) => c.claimId === claim.claimId);
      // Somebody released it voluntarily while this was in flight. That is the
      // race the re-entrancy requirement names, and the answer is to do nothing:
      // the line is already free, and a second event would put a second release
      // for one claim on the permanent record.
      if (!current || current.state !== 'held') return false;

      try {
        await this.incidents.appendEvent(
          slug,
          incidentId,
          {
            type: LINE_EVENT_TYPES.released,
            expectedSeq: nextSeq(timeline),
            payload: {
              claimId: claim.claimId,
              lineKey: claim.lineKey,
              humanActorId: expiry.humanActorId,
              // The value the post-incident record reads to distinguish this
              // from a hand-off.
              reason: 'lease-expired',
              expiredAt: new Date(expiry.expiredAtMs).toISOString(),
              at: new Date().toISOString(),
            },
          },
          expiry.humanActorId,
        );
        this.logger.log(
          `released line ${claim.lineKey} on ${incidentId}: the holder's presence lease expired`,
        );
        return true;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }
    return false;
  }

  private async timeline(slug: string, incidentId: string): Promise<EdgeTimelineEvent[]> {
    const events = await this.incidents.getTimeline(slug, incidentId);
    return events.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      occurredAt: e.occurredAt,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
  }
}

/**
 * The next free `seq`, computed the way `EdgeShareService.consume` computes it.
 *
 * MAX + 1, not `length`: the timeline read can be filtered (it is not here, but
 * the helper should not depend on that), and a `length`-based guess on a
 * filtered read appends into the middle of the stream.
 */
function nextSeq(timeline: readonly EdgeTimelineEvent[]): number {
  return timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
}
