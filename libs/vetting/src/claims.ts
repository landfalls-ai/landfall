// claims.ts — the claim/admission PROJECTION (feature 034). A pure, total fold
// of the engagement timeline, mirroring the shipped `projectVetting` exactly.
//
// Invariant 5 taken literally: THERE IS NO HIDDEN MUTABLE SCORE. Every field
// below is recomputed from the log plus the effective policy plus an INJECTED
// clock. Nothing here reads `Date.now()`; the one time-dependent behavior (decay)
// either marks a claim `stale` or produces a PENDING DEMOTION which the service
// materializes as an explicit `claim.demoted` event — a claim never silently
// disappears from shared context.
//
// It never mutates or deletes a claim's originating event (FR-012): admission is
// a membership decision expressed as `admittedSeqs`, exactly as 029 expresses
// quarantine as `quarantinedSeqs`.
//
// ADMISSION IS STICKY. Once a `claim.admitted` event exists, a later contest does
// NOT silently drop the claim back out — contesting an already-admitted claim is
// feature 029's flag → vote → quarantine path (operator-confirmed clarification:
// "034 adds only the gate in"). The only ways back out are an explicit demotion
// event, a human override, withdrawal, decay under `demoteOnStale`, and a failed
// platform re-verification.

import { decideAdmission, latestVerification, type AdmissionEvidence } from './admission';
import { CLAIM_EVENT_TYPES } from './events';
import { clampToFloor, KIND_POLICIES, tightenOnly } from './kinds';
import {
  voterKey,
  type ActorRef,
  type AdmissionDecision,
  type AdmissionOutcome,
  type AdmissionPolicy,
  type AdmissionTrigger,
  type Claim,
  type ClaimClass,
  type ClaimsProjection,
  type ClassBar,
  type Corroboration,
  type DemotionTrigger,
  type PendingDemotion,
  type ProvenanceRef,
  type Shortfall,
  type VerificationRecord,
  type VettingEvent,
} from './types';
import { CLAIM_CLASSES } from './types';

export interface ProjectClaimsOptions {
  policy?: AdmissionPolicy;
  engagementOpen?: boolean;
  /** The EFFECTIVE gate = product `ADMISSION_GATE_ENABLED` AND the tenant flag.
   * Defaults to `true` so the pure lib is testable without the switch; the
   * core-api caller always passes the real value. */
  gateEnabled?: boolean;
  /** When the tenant switched the gate on. Claims staged BEFORE this are
   * grandfathered as admitted (FR-038), so flipping the switch mid-engagement
   * removes nothing. Injected, never derived from the wall clock. */
  gateEnabledAt?: string;
  /** REPORT-ONLY mode (#253). When true the projection returned is the
   * PASS-THROUGH one — byte-identical to `gateEnabled: false`, including
   * `admittedSeqs`, `stagedSeqsByAuthorKey` and every claim's `state` — and the
   * real-bars decision is computed alongside it purely to report, in
   * `wouldExcludeSeqs` / `Claim.wouldBeStaged`, what the gate WOULD have held.
   *
   * Shadow deliberately does not thread a third value through the fold below.
   * The fold decides who is in shared context, and the one thing shadow must
   * guarantee is that it never changes that answer; running it twice and
   * returning the pass-through half makes that true by construction rather than
   * by every branch remembering to check a flag. */
  shadow?: boolean;
  /** The injected clock used for decay. Absent ⇒ no claim is ever stale. */
  now?: string;
}

const UNKNOWN_ACTOR: ActorRef = { humanActorId: '', agentInstanceId: '', displayName: 'unknown' };

/** Resolve an ActorRef from an event's payload/actor fields. Never surfaces a raw
 * id — falls back to a role label (FR-024 / invariant 16). Mirrors the resolver
 * feature 029 already uses. */
function resolveActor(e: VettingEvent | undefined): ActorRef {
  if (!e) return { ...UNKNOWN_ACTOR };
  const p = e.payload ?? {};
  const humanActorId = String((p['humanActorId'] as string) ?? (e.actorType === 'human' ? (e.actorId ?? '') : '') ?? '');
  const agentInstanceId = String((p['agentInstanceId'] as string) ?? (e.actorType === 'system' ? (e.actorId ?? '') : '') ?? '');
  const rawKind = p['kind'] as ActorRef['kind'] | undefined;
  const kind: ActorRef['kind'] = rawKind ?? (e.actorType === 'system' ? 'agent' : undefined);
  const edgeAgentLabel = p['edgeAgentLabel'] ? String(p['edgeAgentLabel']) : undefined;
  const explicitName = p['displayName'] ? String(p['displayName']) : '';
  const fallbackName =
    explicitName || edgeAgentLabel || (e.actorId === 'diagnosis-agent' ? 'Diagnosis Agent' : '') || (kind === 'agent' ? 'Agent' : 'Participant');
  return { humanActorId, agentInstanceId, edgeAgentLabel, displayName: fallbackName, kind };
}

function asClass(v: unknown): ClaimClass {
  // Unknown/absent ⇒ the CONSERVATIVE tier, never the permissive one. A claim
  // whose class we cannot read must not slip in under an observation's bar.
  return CLAIM_CLASSES.includes(v as ClaimClass) ? (v as ClaimClass) : 'causal';
}

function asProvenance(v: unknown): ProvenanceRef[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r) => ({
      sourceType: (r['sourceType'] ?? 'finding') as ProvenanceRef['sourceType'],
      ...(Number.isFinite(Number(r['sourceSeq'])) ? { sourceSeq: Number(r['sourceSeq']) } : {}),
      quote: String(r['quote'] ?? ''),
    }));
}

interface Acc {
  seq: number;
  class: ClaimClass;
  author: ActorRef;
  statement: string;
  statementText?: string;
  provenance: ProvenanceRef[];
  descriptorRef?: string;
  contradicts: number[];
  at: string;
  positions: Map<string, Corroboration>;
  verifications: VerificationRecord[];
  history: AdmissionDecision[];
  withdrawn: boolean;
  /** The latest human override, which beats the computed decision (invariant 2). */
  override?: { admit: boolean; at: string; by: ActorRef };
  /** Sequence number of the newest live `claim.admitted`, if it is not superseded
   * by a later `claim.demoted`. */
  admittedByEvent?: { trigger: AdmissionTrigger; at: string };
  demotedAfterAdmit: boolean;
  /** Trigger of the most recent demotion event, if any. */
  lastDemotion?: DemotionTrigger;
  /** Feature 20260920-132909 (US1): stamped by `AdmissionService.stage()` onto
   * this claim's own `claim.staged` payload at genesis — read here verbatim,
   * never re-derived. */
  taintedByToolError: boolean;
}

/**
 * Fold the engagement timeline into the claim/admission state.
 *
 * `events` may be the full timeline (real usage) or just the claim events (unit
 * tests). Unknown/legacy events are ignored and NEVER throw.
 */
export function projectClaims(events: VettingEvent[], opts?: ProjectClaimsOptions): ClaimsProjection {
  // ---- shadow (#253): two projections, and the enforcing one is DISCARDED.
  if (opts?.shadow) return shadowProjection(events, opts);

  const list = [...(events ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const gateEnabled = opts?.gateEnabled ?? true;
  const now = opts?.now;

  let policy: AdmissionPolicy = clampToFloor(opts?.policy ?? KIND_POLICIES.incident);
  // Feature 20260920-132909 (US2): a pure fact about event order — the latest
  // of the two autonomous-mode event types, defaulting to off. Folded exactly
  // like `policy` above, over the SAME `events` array, so it is automatically
  // consistent at every `projectClaims` call site with zero new wiring.
  let isAutonomousModeOn = false;

  const accs = new Map<number, Acc>();

  for (const e of list) {
    const p = e.payload ?? {};
    const at = String((p['at'] as string) ?? e.occurredAt ?? '');
    const claimSeq = Number(p['claimSeq']);

    switch (e.type) {
      case CLAIM_EVENT_TYPES.staged: {
        if (typeof e.seq !== 'number') break;
        accs.set(e.seq, {
          seq: e.seq,
          class: asClass(p['claimClass']),
          author: resolveActor(e),
          statement: String(p['statement'] ?? ''),
          ...(typeof p['statementText'] === 'string' && p['statementText'] ? { statementText: p['statementText'] as string } : {}),
          provenance: asProvenance(p['provenance']),
          ...(p['descriptorRef'] ? { descriptorRef: String(p['descriptorRef']) } : {}),
          contradicts: Array.isArray(p['contradicts']) ? (p['contradicts'] as unknown[]).map(Number).filter((n) => Number.isFinite(n)) : [],
          at,
          positions: new Map(),
          verifications: [],
          history: [],
          withdrawn: false,
          demotedAfterAdmit: false,
          taintedByToolError: p['taintedByToolError'] === true,
        });
        break;
      }
      case CLAIM_EVENT_TYPES.corroborated:
      case CLAIM_EVENT_TYPES.contested: {
        const acc = accs.get(claimSeq);
        if (!acc) break;
        const actor = resolveActor(e);
        const position = e.type === CLAIM_EVENT_TYPES.contested || p['position'] === 'contest' ? 'contest' : 'corroborate';
        // ONE active position per (actor, claim) — a re-submission REPLACES.
        acc.positions.set(voterKey(actor), { claimSeq, position, actor, reason: String(p['reason'] ?? '') || undefined, at });
        break;
      }
      case CLAIM_EVENT_TYPES.verified: {
        const acc = accs.get(claimSeq);
        if (!acc) break;
        acc.verifications.push({
          claimSeq,
          outcome: p['outcome'] === 'failed' ? 'failed' : 'succeeded',
          descriptorRef: String(p['descriptorRef'] ?? ''),
          detail: String(p['detail'] ?? ''),
          at,
        });
        break;
      }
      case CLAIM_EVENT_TYPES.admitted: {
        const acc = accs.get(claimSeq);
        if (!acc) break;
        const trigger = (p['trigger'] as AdmissionTrigger) ?? 'bar-met';
        acc.admittedByEvent = { trigger, at };
        acc.demotedAfterAdmit = false;
        acc.lastDemotion = undefined;
        if (trigger === 'human-override') acc.override = { admit: true, at, by: resolveActor(e) };
        acc.history.push({
          claimSeq,
          state: 'admitted',
          trigger,
          ...(trigger === 'human-override' ? { decidedBy: resolveActor(e) } : {}),
          ...(trigger === 'human-override' && typeof p['reason'] === 'string' && p['reason'] ? { reason: String(p['reason']) } : {}),
          ...(p['outcomeSnapshot'] ? { outcomeSnapshot: p['outcomeSnapshot'] as AdmissionOutcome } : {}),
          at,
          seq: e.seq,
        });
        break;
      }
      case CLAIM_EVENT_TYPES.demoted: {
        const acc = accs.get(claimSeq);
        if (!acc) break;
        const trigger = (p['trigger'] as DemotionTrigger) ?? 'decay';
        acc.demotedAfterAdmit = true;
        acc.lastDemotion = trigger;
        if (trigger === 'human-override') acc.override = { admit: false, at, by: resolveActor(e) };
        acc.history.push({
          claimSeq,
          state: 'staged',
          trigger,
          ...(trigger === 'human-override' ? { decidedBy: resolveActor(e) } : {}),
          ...(p['shortfall'] ? { shortfall: p['shortfall'] as Shortfall } : {}),
          at,
          seq: e.seq,
        });
        break;
      }
      case CLAIM_EVENT_TYPES.withdrawn: {
        const acc = accs.get(claimSeq);
        if (!acc) break;
        acc.withdrawn = true;
        acc.history.push({ claimSeq, state: 'withdrawn', trigger: 'human-override', decidedBy: resolveActor(e), at, seq: e.seq });
        break;
      }
      case CLAIM_EVENT_TYPES.policyTightened: {
        // Per-engagement override — STRICTER ONLY. A loosening payload is a no-op.
        policy = tightenOnly(policy, { bars: p['bars'] as Record<ClaimClass, ClassBar> | undefined });
        break;
      }
      case CLAIM_EVENT_TYPES.autonomousModeEnabled: {
        isAutonomousModeOn = true;
        break;
      }
      case CLAIM_EVENT_TYPES.autonomousModeDisabled: {
        isAutonomousModeOn = false;
        break;
      }
      default:
        break; // unknown/legacy events never touch admission
    }
  }

  // ---- resolve state, in ascending seq order so `contradicts` can only ever
  // ---- reference an EARLIER claim's already-settled admission state.
  const claims: Claim[] = [];
  const admittedSeqs: number[] = [];
  const staleSeqs: number[] = [];
  const stagedSeqsByAuthorKey: Record<string, number[]> = {};
  const pendingDemotions: PendingDemotion[] = [];
  let withdrawnCount = 0;

  const admittedSoFar: Claim[] = [];
  const ordered = [...accs.values()].sort((a, b) => a.seq - b.seq);

  for (const acc of ordered) {
    const evidence: AdmissionEvidence = {
      positions: [...acc.positions.values()],
      verifications: acc.verifications,
      admittedClaims: admittedSoFar,
      taintedByToolError: acc.taintedByToolError,
      isAutonomousModeOn,
    };
    const outcome = decideAdmission(toClaim(acc, 'staged'), evidence, policy, now ?? acc.at);

    const grandfathered = gateEnabled && !!opts?.gateEnabledAt && !!acc.at && acc.at < opts.gateEnabledAt;
    const { stale, evidenceAgeMs } = decayOf(acc, policy, now);
    const staleDemote = stale && policy.demoteOnStale;
    const verificationFailed = latestVerification(acc.verifications)?.outcome === 'failed';
    const liveAdmitEvent = !!acc.admittedByEvent && !acc.demotedAfterAdmit;

    let state: Claim['state'];
    let trigger: AdmissionTrigger | undefined;
    let demotion: DemotionTrigger | undefined;

    if (acc.withdrawn) {
      state = 'withdrawn';
    } else if (acc.override) {
      // INVARIANT 2 — a human override beats the computed decision in BOTH
      // directions, and is not undone by decay or by a failed verification.
      state = acc.override.admit ? 'admitted' : 'staged';
      if (acc.override.admit) trigger = 'human-override';
    } else if (!gateEnabled) {
      // INVARIANT 15 — pass-through. Byte-identical to pre-034 behavior.
      state = 'admitted';
      trigger = 'grandfathered';
    } else if (grandfathered) {
      state = 'admitted';
      trigger = 'grandfathered';
    } else {
      // A claim already demoted BY DECAY is re-admittable — but only on FRESH
      // evidence, otherwise decay and re-admission would fight each other on
      // every projection. Staleness alone never blocks a FIRST admission; that
      // would be the silent removal invariant 14 forbids.
      const decayLoop = acc.lastDemotion === 'decay' && stale;
      const wouldAdmit = liveAdmitEvent || (outcome.admit && !decayLoop);

      if (wouldAdmit && staleDemote) {
        // Only demote via an EXPLICIT, attributed, replayable event.
        state = 'staged';
        demotion = 'decay';
      } else if (wouldAdmit && verificationFailed && !outcome.admit) {
        state = 'staged';
        demotion = 'verification-failed';
      } else if (wouldAdmit) {
        state = 'admitted';
        trigger = liveAdmitEvent ? (acc.admittedByEvent?.trigger ?? 'bar-met') : (outcome.trigger ?? 'bar-met');
      } else {
        state = 'staged';
      }
    }

    if (demotion) {
      const shortfall: Shortfall =
        demotion === 'decay'
          ? {
              text: `Re-verify: the supporting evidence for this claim is ${Math.round((evidenceAgeMs ?? 0) / 60000)} minutes old.`,
              missing: { verification: true },
            }
          : (outcome.shortfall ?? { text: 'The platform could not re-resolve this claim’s descriptor.', missing: { verification: true } });
      pendingDemotions.push({ claimSeq: acc.seq, trigger: demotion, shortfall });
      acc.history.push({ claimSeq: acc.seq, state: 'staged', trigger: demotion, shortfall, at: now ?? acc.at });
    }

    const claim = toClaim(acc, state);
    claim.outcome = outcome;
    if (trigger && state === 'admitted') {
      claim.outcome = { ...outcome, admit: true, trigger, shortfall: undefined };
      if (trigger === 'grandfathered') {
        claim.outcome.contributions = [
          ...outcome.contributions,
          {
            signal: 'grandfathered',
            weight: 0,
            why: gateEnabled
              ? 'admitted automatically: this claim predates the admission gate being enabled for this organization'
              : 'the admission gate is disabled for this organization; every claim is shared context',
          },
        ];
      } else if (trigger === 'human-override') {
        claim.outcome.contributions = [
          ...outcome.contributions,
          { signal: 'human-override', weight: 1, why: `admitted by ${acc.override?.by.displayName ?? 'a human'} overriding the computed decision`, actor: acc.override?.by },
        ];
      }
    }
    if (state === 'admitted' && stale) {
      claim.stale = true;
      staleSeqs.push(acc.seq);
    }
    if (evidenceAgeMs !== undefined) claim.evidenceAgeMs = evidenceAgeMs;

    if (state === 'admitted') {
      admittedSeqs.push(acc.seq);
      admittedSoFar.push(claim);
    } else if (state === 'staged') {
      const key = voterKey(acc.author);
      (stagedSeqsByAuthorKey[key] ??= []).push(acc.seq);
    } else {
      withdrawnCount += 1;
    }

    claims.push(claim);
  }

  return {
    claims,
    admittedSeqs,
    stagedSeqsByAuthorKey,
    staleSeqs,
    withdrawnCount,
    pendingDemotions,
    engagementOpen: opts?.engagementOpen ?? deriveEngagementOpen(list),
    gateEnabled,
    mode: gateEnabled ? 'on' : 'off',
    wouldExcludeSeqs: [],
    policy,
    isAutonomousModeOn,
  };
}

/**
 * REPORT-ONLY admission (#253) — the shadow step between OFF and ON.
 *
 * Runs the fold twice over the same events: once with the gate OPEN (the
 * pass-through result that is actually returned, so shared context is exactly
 * what it would be with the gate off) and once CLOSED (thrown away except for
 * the question "which claims would this have held?").
 *
 * The enforcing half is used for NOTHING else. In particular its
 * `pendingDemotions` are dropped: a shadow run must not cause the service to
 * materialize a `claim.demoted` event, or "report-only" would be writing to the
 * timeline it claims only to observe.
 */
function shadowProjection(events: VettingEvent[], opts: ProjectClaimsOptions): ClaimsProjection {
  const passThrough = projectClaims(events, { ...opts, shadow: false, gateEnabled: false });
  const enforcing = projectClaims(events, { ...opts, shadow: false, gateEnabled: true });

  const wouldBeStaged = new Map<number, Claim>();
  for (const c of enforcing.claims) if (c.state === 'staged') wouldBeStaged.set(c.seq, c);

  return {
    ...passThrough,
    mode: 'shadow',
    // `gateEnabled` stays FALSE — shadow enforces nothing, and every consumer
    // that branches on it (the 042 brief's "nothing is established" honesty, the
    // context filter's pass-through, the web staging area) is right to treat
    // shadow as off.
    gateEnabled: false,
    wouldExcludeSeqs: [...wouldBeStaged.keys()].sort((a, b) => a - b),
    claims: passThrough.claims.map((c) => {
      const shadowed = wouldBeStaged.get(c.seq);
      if (!shadowed) return c;
      return { ...c, wouldBeStaged: true as const, ...(shadowed.outcome ? { wouldBeOutcome: shadowed.outcome } : {}) };
    }),
  };
}

function toClaim(acc: Acc, state: Claim['state']): Claim {
  return {
    seq: acc.seq,
    class: acc.class,
    author: acc.author,
    // A withdrawn claim's CONTENT is hidden, but the event is never deleted
    // (hide-not-delete, exactly as 029's quarantine — invariant 4).
    statement: state === 'withdrawn' ? '' : acc.statement,
    ...(acc.statementText && state !== 'withdrawn' ? { statementText: acc.statementText } : {}),
    provenance: acc.provenance,
    ...(acc.descriptorRef ? { descriptorRef: acc.descriptorRef } : {}),
    state,
    contradicts: acc.contradicts,
    history: acc.history,
    // The active-position map itself, not a recount of it — see `Claim.positions`.
    positions: [...acc.positions.values()],
    at: acc.at,
  };
}

/** Age of the newest SUPPORTING evidence, and whether it is past the window. */
function decayOf(acc: Acc, policy: AdmissionPolicy, now: string | undefined): { stale: boolean; evidenceAgeMs?: number } {
  if (!now || policy.freshnessMs === null || !Number.isFinite(policy.freshnessMs)) return { stale: false };
  const stamps = [acc.at, ...[...acc.positions.values()].map((p) => p.at), ...acc.verifications.map((v) => v.at)].filter(Boolean);
  const newest = stamps.reduce((a, b) => (a > b ? a : b), '');
  const t0 = Date.parse(newest);
  const t1 = Date.parse(now);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return { stale: false };
  const age = t1 - t0;
  return { stale: age > (policy.freshnessMs as number), evidenceAgeMs: age };
}

/** Fast membership check for the context filter + the room feed. */
export function isAdmitted(projection: ClaimsProjection, seq: number): boolean {
  return projection.admittedSeqs.includes(seq);
}

/** Derive open/closed from the timeline — a resolved/closed status FREEZES
 * admission. Mirrors feature 029's `deriveIncidentOpen` exactly. Exported so
 * `@landfall/scribe`'s postmortem tense is this same fold, not a copy. */
export function deriveEngagementOpen(events: VettingEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'status.changed') {
      const status = String((e.payload ?? {})['status'] ?? '').toLowerCase();
      if (status === 'resolved' || status === 'closed') return false;
      if (status === 'open' || status === 'investigating' || status === 'mitigating') return true;
    }
  }
  return true;
}
