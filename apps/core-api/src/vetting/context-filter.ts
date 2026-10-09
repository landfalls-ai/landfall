// context-filter.ts — the feature-029 agent-context EXCLUSION applied at the two
// context-assembly boundaries (diagnosis.service.ts `ports.room.updates` and
// chat-reaction.service.ts `react()`). This is the SC-001 safety enforcement
// point: given an incident timeline, drop every event whose seq is currently
// quarantined (voted-wrong) so no agent turn beginning after quarantine can
// ingest or cite it. Evaluated per turn → next-turn exclusion.
//
// HIDE-NOT-DELETE (FR-018): this only filters the in-memory list handed to the
// agent; the underlying timeline events are never mutated or deleted. Items that
// PASS the filter remain untrusted data — a vote never turns context into an
// instruction (FR-007/SC-004); this decides membership only.
//
// ---------------------------------------------------------------------------
// Feature 034 extends this file rather than adding a second one, DELIBERATELY.
// The whole value of 029's design is that there is exactly ONE place a row can
// be dropped from an agent's context window. Admission is the gate IN;
// quarantine remains the escape hatch OUT; both live here.
//
// Feature 20260903-101046 (shared-context governance, FR-018) adds a THIRD
// drop, bookkeeping, and folds all three into ONE exported function that every
// production call site calls:
//
//     const rows = agentVisible(timeline, viewer, opts);
//     // ≡ admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, opts)
//
// The order is load-bearing. Bookkeeping is dropped first because a
// `governance.pulled` row is not context at all (it records that an agent
// RECEIVED context, and must never itself be received). Quarantine is applied
// before admission so it can never be weakened by admission: a quarantined
// claim stays out regardless of whether it was admitted.
//
// Callers no longer compose the pieces themselves. A structural test
// (`context-filter.structural.spec.ts`) fails the build if any production file
// under `apps/core-api/src` calls `admittedOnly(` or `excludeQuarantined(`
// directly, so no call site can skip the bookkeeping drop by accident. The
// pieces stay exported for unit tests and for this file's own use.
// ---------------------------------------------------------------------------
import {
  CLAIM_EVENT_TYPES,
  GOVERNANCE_EVENT_TYPES,
  VETTING_EVENT_TYPES,
  projectClaims,
  projectVetting,
  voterKey,
  type AdmissionPolicy,
  type ClaimClass,
  type EvidenceLevel,
  type ParticipantKind,
  type QuarantinePolicy,
  type Shortfall,
  type VettingEvent,
} from '@landfall/vetting';

/** The minimal shape both enforcement points share (a timeline row with a seq). */
export interface SeqRow {
  seq?: number;
  type?: string;
  payload?: unknown;
  actorType?: string;
  actorId?: string;
  occurredAt?: string;
}

// ---- rows ABOUT another row (2026-09-29) ----------------------------------

const CLAIM_TYPES: ReadonlySet<string> = new Set<string>(Object.values(CLAIM_EVENT_TYPES));
const VETTING_TYPES: ReadonlySet<string> = new Set<string>(Object.values(VETTING_EVENT_TYPES));

/** A seq-valued payload field, or `undefined` when absent or not a seq. */
function seqField(payload: unknown, field: 'claimSeq' | 'targetSeq'): number | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const raw = (payload as Record<string, unknown>)[field];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  return Number.isInteger(n) ? n : undefined;
}

/**
 * The seq a claim or vetting row is ABOUT: a position, verification,
 * admission, demotion or withdrawal names its claim as `claimSeq`; a flag,
 * vote, quarantine, restore or override names its item as `targetSeq`.
 * `undefined` for every other row, and for the claim and vetting rows that
 * point at nothing (`claim.staged` is the claim itself; a policy change or an
 * autonomous-mode toggle is about the room).
 */
export function aboutSeq(row: SeqRow): number | undefined {
  const type = String(row.type);
  if (CLAIM_TYPES.has(type)) return seqField(row.payload, 'claimSeq');
  if (VETTING_TYPES.has(type)) return seqField(row.payload, 'targetSeq');
  return undefined;
}

/** Compute the currently-quarantined seq set from a timeline (pure projection). */
export function quarantinedSeqSet(timeline: SeqRow[], policy?: QuarantinePolicy): Set<number> {
  const events = timeline as unknown as VettingEvent[];
  return new Set(projectVetting(events, policy ? { policy } : undefined).quarantinedSeqs);
}

/**
 * Return the timeline with every quarantined event removed (hide-not-delete).
 *
 * A quarantined CLAIM takes its claim rows with it (2026-09-29): the
 * corroborations, contests, verifications, admissions and demotions that
 * point at it by `claimSeq`. Each of those can carry free text (a reason, a
 * verification summary, an admin's note) that restates the claim, and the
 * claim itself is gone. The 029 vetting rows about it (the flags and votes
 * that put it there) stay, exactly as before: they are the record of why it
 * was voted wrong.
 */
export function excludeQuarantined<T extends SeqRow>(timeline: T[], policy?: QuarantinePolicy): T[] {
  const quarantined = quarantinedSeqSet(timeline, policy);
  if (quarantined.size === 0) return timeline;
  return timeline.filter((e) => {
    if (quarantined.has(e.seq ?? -1)) return false;
    if (!CLAIM_TYPES.has(String(e.type))) return true;
    const target = seqField(e.payload, 'claimSeq');
    return target === undefined || !quarantined.has(target);
  });
}

// ---- feature 20260903-101046: the BOOKKEEPING drop (FR-018) ----------------

/**
 * Event types that record something ABOUT an agent's context and are never
 * part of it. Today that is exactly `governance.pulled`: the durable record
 * that an agent received the main context. Handing that record back to an
 * agent would be circular (a pull of a pull), and the spec forbids it
 * outright (FR-018).
 *
 * Shared with `realtime/realtime-vetting.filter.ts`, which denies the same set
 * on the edge-socket push path (one set, two chokepoints, so the list cannot
 * drift). The relevance router's own deny-list, `UNROUTABLE_TYPES` in
 * `edge/edge-routing.service.ts`, names the same constant directly.
 */
export const BOOKKEEPING_TYPES: ReadonlySet<string> = new Set<string>([GOVERNANCE_EVENT_TYPES.pulled]);

/** Return the timeline with every bookkeeping row removed. Not a projection:
 * membership is decided by `type` alone, so this is cheap and viewer-free. */
export function excludeBookkeeping<T extends { type?: string }>(timeline: T[]): T[] {
  if (!timeline.some((e) => BOOKKEEPING_TYPES.has(String(e.type)))) return timeline;
  return timeline.filter((e) => !BOOKKEEPING_TYPES.has(String(e.type)));
}

// ---- feature 034: the ADMISSION half of the same chokepoint --------------

/**
 * WHO is this context being assembled for.
 *
 * `humanActorId` is the human who OWNS this agent instance (the feature 006/024
 * actor model already binds an edge agent to the human who joined it). The
 * shared platform investigator agent has NO owning human — which is exactly why
 * it receives admitted context only.
 */
export interface ViewerRef {
  humanActorId?: string;
  agentInstanceId?: string;
  kind?: ParticipantKind;
}

export interface AdmittedOnlyOptions {
  policy?: AdmissionPolicy;
  /** The EFFECTIVE gate: product `ADMISSION_GATE_ENABLED` AND the tenant flag.
   * `false` ⇒ pure pass-through, byte-identical to pre-034 behavior (SC-014).
   * False in SHADOW too — shadow enforces nothing (#253). */
  gateEnabled?: boolean;
  gateEnabledAt?: string;
  now?: string;
}

/**
 * THE SC-001 enforcement point for the admission gate.
 *
 * Contract, for any turn whose assembly begins at `now` with viewer `V`:
 *   • EXCLUDE every claim `staged` at that moment — UNLESS `V` is an agent
 *     instance owned by that claim's author, in which case it is retained and
 *     tagged `staged: true`;
 *   • INCLUDE every claim admitted at that moment;
 *   • an OWNERLESS viewer (the shared investigator) gets admitted context only;
 *   • a claim or vetting row ABOUT a withheld claim (a corroboration, contest,
 *     verification, admission, demotion or withdrawal naming it by `claimSeq`,
 *     a flag or vote naming it by `targetSeq`) is withheld with it, unless
 *     the claim is still staged by `V`'s own person (2026-09-29).
 *
 * Evaluated per turn ⇒ NEXT-TURN semantics in both directions: no turn assembled
 * after staging can see a staged claim, and a turn already in flight may not yet
 * see a just-admitted one.
 *
 * ⚠️ FR-017 — THE PROMPT-INJECTION BOUNDARY. The `staged` tag is a NEUTRAL
 * MARKER and is the ONLY field this filter adds. It never attaches `level`,
 * `contributions`, corroborator identity, or any other endorsement to a row.
 * An admitted claim must reach an agent framed EXACTLY like any other context
 * row: admission changed its VISIBILITY, not its authority. It is still
 * untrusted data, and it is never an instruction.
 */
export function admittedOnly<T extends SeqRow>(timeline: T[], viewer: ViewerRef | undefined, opts?: AdmittedOnlyOptions): Array<T & { staged?: true }> {
  // Pass-through when the gate is off — nothing is staged, nothing is dropped.
  if (opts?.gateEnabled === false) return timeline;

  const events = timeline as unknown as VettingEvent[];
  const projection = projectClaims(events, {
    ...(opts?.policy ? { policy: opts.policy } : {}),
    gateEnabled: opts?.gateEnabled ?? true,
    ...(opts?.gateEnabledAt ? { gateEnabledAt: opts.gateEnabledAt } : {}),
    ...(opts?.now ? { now: opts.now } : {}),
  });

  // No claims in this engagement at all ⇒ nothing to filter (fast path, and it
  // keeps referential identity for the common case) — unless a gated edge row
  // exists whose claim has not been staged yet (feature 20260904-095747).
  const anyGated = timeline.some((row) => {
    const p = row.payload as Record<string, unknown> | null | undefined;
    return Boolean(p && typeof p === 'object' && p['gated'] === true);
  });
  if (projection.claims.length === 0 && !anyGated) return timeline;

  const admitted = new Set(projection.admittedSeqs);

  // Ownership (FR-015): a staged claim survives only for an agent instance bound
  // to that claim's author. An ownerless viewer keeps NOTHING staged.
  const ownedStaged = new Set<number>();
  const ownerKey = viewer?.humanActorId ? voterKey({ humanActorId: viewer.humanActorId, agentInstanceId: '', displayName: '', kind: 'member' }) : '';
  if (ownerKey) for (const s of projection.stagedSeqsByAuthorKey[ownerKey] ?? []) ownedStaged.add(s);

  const claimSeqs = new Set(projection.claims.map((c) => c.seq));

  // Feature 20260904-095747 (D1): an edge agent's finding / hypothesis row is
  // stamped `gated: true` at append and is a SOURCE of a staged claim (the
  // claim's provenance points at it). Such a row follows its claim: delivered
  // when some claim that cites it is admitted, to the author's own agent while
  // it waits, and to nobody else — whether or not the claim exists yet, which
  // is what closes the race between the edge append and the staging.
  const isGated = (row: SeqRow): boolean => {
    const p = row.payload as Record<string, unknown> | null | undefined;
    return Boolean(p && typeof p === 'object' && p['gated'] === true);
  };
  // A gated row is unlocked ONLY by a claim its own author staged for it —
  // the same human AND the same agent instance the row carries (that is what
  // `EdgeStagingService` stages with). A citation from anyone else's claim,
  // however admitted, is evidence about the row, not a review of it (senior
  // review of PR #2174, finding 2: any member can stage a claim citing an
  // arbitrary seq, so citation alone must never open a row).
  // A gated row that carries `gatedSourceSeq` (the codeFinding widget pair an
  // edge finding's snippet produces, edge.service.ts) is not a source of its
  // own: it FOLLOWS the row it names — same author, same unlock, same fate.
  const sourceKey = (row: SeqRow): number => {
    const p = row.payload as Record<string, unknown> | null | undefined;
    const via = p && typeof p === 'object' ? p['gatedSourceSeq'] : undefined;
    return typeof via === 'number' ? via : (row.seq ?? -1);
  };
  const gatedBySeq = new Map<number, Record<string, unknown>>();
  for (const row of timeline) {
    if (isGated(row) && typeof row.seq === 'number' && sourceKey(row) === row.seq) gatedBySeq.set(row.seq, row.payload as Record<string, unknown>);
  }
  const stagedFor = (ref: { sourceSeq?: number }, author: { humanActorId?: string; agentInstanceId?: string } | undefined): boolean => {
    const p = typeof ref.sourceSeq === 'number' ? gatedBySeq.get(ref.sourceSeq) : undefined;
    return Boolean(p && author && p['humanActorId'] === author.humanActorId && (p['agentInstanceId'] ?? '') === (author.agentInstanceId ?? ''));
  };
  const admittedSources = new Set<number>();
  const ownedSources = new Set<number>();
  if (gatedBySeq.size > 0) {
    for (const c of projection.claims) {
      for (const ref of c.provenance ?? []) {
        if ((ref.sourceType !== 'finding' && ref.sourceType !== 'hypothesis') || typeof ref.sourceSeq !== 'number') continue;
        if (!stagedFor(ref, c.author)) continue;
        if (admitted.has(c.seq)) admittedSources.add(ref.sourceSeq);
        if (ownedStaged.has(c.seq)) ownedSources.add(ref.sourceSeq);
      }
    }
  }
  const ownsRow = (row: SeqRow): boolean => {
    const p = gatedBySeq.get(sourceKey(row)) ?? (row.payload as Record<string, unknown> | null | undefined);
    return Boolean(viewer?.humanActorId && p && typeof p === 'object' && p['humanActorId'] === viewer.humanActorId);
  };

  const out: Array<T & { staged?: true }> = [];
  // Every claim row and gated row this viewer does not get. A row ABOUT one of
  // them is withheld too (below).
  const withheld = new Set<number>();
  for (const row of timeline) {
    const seq = row.seq ?? -1;
    if (!claimSeqs.has(seq) && isGated(row)) {
      const key = sourceKey(row);
      if (admittedSources.has(key)) {
        out.push(row);
      } else if (ownedSources.has(key) || ownsRow(row)) {
        out.push({ ...row, staged: true as const });
      } else {
        withheld.add(seq);
      }
      continue;
    }
    // Rows that are not claims are decided below, by what they are about.
    if (!claimSeqs.has(seq)) {
      out.push(row);
      continue;
    }
    if (admitted.has(seq)) {
      out.push(row);
      continue;
    }
    if (ownedStaged.has(seq)) {
      // The author's own agent may see the author's own staged claim, marked as
      // staged. Nothing else about the row changes.
      out.push({ ...row, staged: true as const });
      continue;
    }
    // staged (for anyone else) or withdrawn → excluded.
    withheld.add(seq);
  }
  if (withheld.size === 0) return out;

  // 2026-09-29: a row ABOUT a withheld claim is withheld with it. Hiding the
  // claim's own row was not enough: a corroboration or contest carries a free
  // text `reason`, a verification carries the claim's descriptor and a summary
  // of the data behind it, a demotion its shortfall, an admission an admin's
  // note, and a flag or vote on the claim its own reason. Every one of those
  // can restate the claim ("the replica did not lose quorum, 14:02 was
  // staging"), and every agent read and the live edge push handed them over
  // while the claim they answer was still gated. The same holds for a flag or
  // vote on a withheld gated row.
  //
  // The one exception is the viewer's own side: a claim still staged by the
  // viewer's own person, whether by hand or through one of their agents. What
  // other people said about it is theirs to read (the author's agent already
  // holds the finding itself, as the staged gated row above), and nothing in
  // it is anyone else's content. A withdrawn claim has no such exception: it
  // was taken back, and so is everything about it.
  const viewerHuman = viewer?.humanActorId ?? '';
  const claimBySeq = new Map(projection.claims.map((c) => [c.seq, c] as const));
  const onViewersSide = (target: number): boolean => {
    const claim = claimBySeq.get(target);
    return Boolean(viewerHuman && claim && claim.state === 'staged' && claim.author?.humanActorId === viewerHuman);
  };
  return out.filter((row) => {
    const target = aboutSeq(row);
    return target === undefined || !withheld.has(target) || onViewersSide(target);
  });
}

// ---- THE chokepoint: what an agent may see ---------------------------------

/**
 * Everything an agent-facing read may hand over, in the one order that keeps
 * every drop honest:
 *
 *     admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, opts)
 *
 * Bookkeeping first, because a `governance.pulled` row is not context and no
 * later stage should ever have to reason about it. Quarantine before admission,
 * so admission can never weaken quarantine (FR-019). Same generic signature
 * as `admittedOnly`: the only field ever ADDED to a row is the neutral
 * `staged` marker, and only for the author's own agent (FR-017).
 *
 * This is the ONLY entry point production code may call. See the header and
 * `context-filter.structural.spec.ts`.
 */
export function agentVisible<T extends SeqRow>(timeline: T[], viewer: ViewerRef | undefined, opts?: AdmittedOnlyOptions): Array<T & { staged?: true }> {
  return admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, opts);
}

// ---- #253: the SHADOW report ---------------------------------------------

/** One row `admittedOnly` would have dropped for this viewer, had the gate been
 * enforcing. Deliberately carries no statement text: this is destined for the
 * structured log, and an incident's claim text does not belong there. */
export interface ShadowExclusion {
  seq: number;
  claimClass: ClaimClass;
  /** The machine-checkable gap — what the claim would have needed. */
  missing?: Shortfall['missing'];
  /** The evidence level it actually reached, for measuring how far short. */
  level?: EvidenceLevel;
}

/**
 * What the admission gate WOULD have excluded from this viewer's context (#253).
 *
 * Answers the shadow-mode question at the same boundary the enforcement would
 * have happened, and for the same viewer — so the friction it reports is the
 * friction that viewer would actually have felt, not a room-level average. A
 * claim the author's own agent would still have seen (FR-015) is NOT an
 * exclusion for that viewer and is absent here.
 *
 * Pure and side-effect-free: it computes, the caller logs. Returns `[]` for
 * every mode other than shadow, so a caller may call it unconditionally.
 *
 * Takes the RAW timeline. It applies the same bookkeeping and quarantine drops
 * `agentVisible` applies before admission, so the report is computed over
 * exactly the rows an enforcing gate would have judged, and no call site has
 * to compose those drops by hand (the structural test forbids it).
 */
export function shadowExclusions<T extends SeqRow>(timeline: T[], viewer: ViewerRef | undefined, opts?: AdmittedOnlyOptions & { shadow?: boolean }): ShadowExclusion[] {
  if (!opts?.shadow) return [];

  const events = excludeQuarantined(excludeBookkeeping(timeline)) as unknown as VettingEvent[];
  const projection = projectClaims(events, {
    ...(opts.policy ? { policy: opts.policy } : {}),
    shadow: true,
    ...(opts.gateEnabledAt ? { gateEnabledAt: opts.gateEnabledAt } : {}),
    ...(opts.now ? { now: opts.now } : {}),
  });
  if (projection.wouldExcludeSeqs.length === 0) return [];

  // The author's own agent keeps the author's own staged claims even when the
  // gate is enforcing, so those are not exclusions for this viewer.
  const ownerKey = viewer?.humanActorId ? voterKey({ humanActorId: viewer.humanActorId, agentInstanceId: '', displayName: '', kind: 'member' }) : '';
  const owned = new Set<number>();
  if (ownerKey) {
    const enforcing = projectClaims(events, {
      ...(opts.policy ? { policy: opts.policy } : {}),
      gateEnabled: true,
      ...(opts.gateEnabledAt ? { gateEnabledAt: opts.gateEnabledAt } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    for (const s of enforcing.stagedSeqsByAuthorKey[ownerKey] ?? []) owned.add(s);
  }

  const out: ShadowExclusion[] = [];
  for (const seq of projection.wouldExcludeSeqs) {
    if (owned.has(seq)) continue;
    const claim = projection.claims.find((c) => c.seq === seq);
    const outcome = claim?.wouldBeOutcome;
    out.push({
      seq,
      claimClass: claim?.class ?? 'causal',
      ...(outcome?.shortfall ? { missing: outcome.shortfall.missing } : {}),
      ...(outcome?.level ? { level: outcome.level } : {}),
    });
  }
  return out;
}

