// joined-humans.service.ts — the authoritative CURRENTLY-JOINED-HUMANS roster
// (Landfall Edge T038; `data-model.md` §3, FR-029/FR-030).
//
// ⚠️ THIS IS THE LARGEST GAP IN THE MODEL, AND IT IS A GAP OF ABSENCE: NO SUCH
// SET EXISTS TODAY, and FR-030's quorum denominator is defined in terms of it.
// Three separate things look like a roster and none of them is one:
//
//   • `projectPresence` skips any participant lacking EITHER id
//     (`libs/edge-consolidation/src/projections.ts:43` is
//     `if (!human || !agent) continue;`), which makes it a roster of
//     human-plus-edge-agent PAIRS, not of humans;
//   • `RoomStateService`'s live store defaults `kind` to `'agent'` with a 24 h
//     TTL (`room-state.port.ts:105,172`), so it is a cache, not a truth;
//   • there is no `IncidentParticipant` model in `schema.prisma` at all.
//
// The consequence, stated plainly in `data-model.md` §3: **a web-only human
// investigator with no edge agent is invisible to every roster that exists.**
// Counting a majority against a denominator that cannot see some of the humans
// in the room is not a majority.
//
// ── HOW IT IS BUILT ─────────────────────────────────────────────────────────
//
// A FOLD OVER THE DURABLE TIMELINE, RECOMPUTED FRESH ON EVERY CALL — never a
// stored counter. That discipline is not invented here; `libs/vetting/src/
// divergence.ts:24-42` states it for this codebase: *"recomputed fresh, on every
// call, purely from the durable timeline — trivially replica-safe, correct even
// if a request lands on a brand-new instance mid-session."* A stored roster
// would need an owner, an invalidation rule, and a story for the replica that
// never saw the join.
//
// Keyed by `voterKey(actor)` (`libs/vetting/src/types.ts:587-592`), REUSED
// VERBATIM. That is what collapses a person's direct vote and their bridge's
// vote into ONE voter, and it is already regression-tested in
// `libs/vetting/test/bridge-quorum.spec.ts`.
//
// ── THE LIVENESS RULE, AND WHY IT IS THE FEATURE'S ONLY ONE ─────────────────
//
// A human can vanish without ever emitting a `left` event: the laptop sleeps,
// the VPN drops, the browser tab closes. `EDGE_AGENT_INTEGRATION.md` §16 already
// specifies the platform's answer for exactly this failure class — *"mark
// presence offline after the heartbeat lease expires"* — so this reuses it
// rather than inventing a second one. The lease TTL is `DEFAULT_STALE_MS`, the
// constant the existing heartbeat mechanism already uses, NOT a new number.
//
// ⚠️ THIS EXPIRY IS THE FEATURE'S SINGLE LIVENESS SIGNAL AND IT HAS **TWO**
// CONSUMERS, BY DECISION (Clarifications 2026-08-31 follow-up; FR-029/FR-030):
//
//   1. the quorum denominator here, and
//   2. the auto-release of that human's `LineClaim`s (T220).
//
// Both hang off ONE observable transition, exposed by
// {@link JoinedHumansService.leaseExpiries}. A second consumer re-deriving "is
// this human present?" on its own timer or its own threshold is exactly the
// two-implementations drift `quorum.ts`'s own extraction exists to prevent — and
// two liveness rules that can disagree about whether somebody is in the room is
// a quorum bug and a stuck-claim bug at the same time.
//
// AN EXPIRED-LEASE HUMAN IS NOT REMOVED FROM THE ROOM. They keep their
// membership, their history and every contribution they made; they are excluded
// from the DENOMINATOR until heartbeats resume, and re-entering it requires
// nothing but that. Their claims, by contrast, DO release — membership and an
// exclusive claim are different things, and only the claim blocks the room.
import { Injectable } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { DEFAULT_STALE_MS } from '@landfall/edge-consolidation';
import { requiredForMajority, voterKey, type ActorRef, type ParticipantKind } from '@landfall/vetting';

import { IncidentsService } from '../incidents/incidents.service';

/** The lease TTL. The EXISTING heartbeat constant, deliberately re-exported
 * rather than redeclared, so there is one number and one place to change it. */
export const HEARTBEAT_LEASE_MS = DEFAULT_STALE_MS;

/** One human on the roster. */
export interface JoinedHuman {
  /** `human:<humanActorId>` — `voterKey(actor)`'s output, reused verbatim. */
  voterKey: string;
  humanActorId: string;
  displayName: string;
  kind: ParticipantKind;
  /** When the timeline first shows them in the room. */
  joinedAtMs: number;
  /** The most recent evidence they were live: a heartbeat, a contribution, or
   * any event they authored AS THEMSELVES. An event their agent authored on
   * their session (`kind: 'agent'`, their `humanActorId`) is deliberately not
   * evidence about the person — see the fold's own note on that line. */
  lastActiveMs: number;
  /** Have they explicitly left? A left human is off the roster entirely; an
   * expired-lease human is on it and out of the denominator. The distinction is
   * the whole point. */
  left: boolean;
  /** Is their heartbeat lease live as of `now`? */
  leaseLive: boolean;
}

/** The roster plus the derived denominator, in one shape so a caller cannot
 * accidentally count the wrong list. */
export interface JoinedHumansRoster {
  /** Everyone the timeline says is in the room, expired leases included. */
  members: JoinedHuman[];
  /**
   * ⚠️ FR-030's DENOMINATOR. Humans whose lease is live — not `members.length`.
   * Exposed as its own field rather than left to a caller's `.filter()`,
   * because a caller that filtered differently would be the second liveness
   * rule this file exists to prevent.
   */
  denominator: JoinedHuman[];
  asOfMs: number;
}

/** One lease-expiry transition: this human WAS live and is not any more.
 * The single signal, with its two consumers named in this file's header. */
export interface LeaseExpiry {
  voterKey: string;
  humanActorId: string;
  /** When their lease ran out (last activity + the TTL). */
  expiredAtMs: number;
}

/** Timeline event types that put a human in the room, or take them out. */
const JOINED = 'edge.participant.joined';
const LEFT = 'edge.participant.left';

function ms(iso: string | undefined): number {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

@Injectable()
export class JoinedHumansService {
  constructor(private readonly incidents: IncidentsService) {}

  /** The roster for an incident, folded fresh from the durable timeline. */
  async roster(
    tenantId: string,
    incidentId: string,
    nowMs: number = Date.now(),
  ): Promise<JoinedHumansRoster> {
    const timeline = await this.incidents.getTimelineByTenant(tenantId, incidentId);
    return this.foldRoster(timeline, nowMs);
  }

  /**
   * The fold itself — PURE and exported for testing, because a roster whose
   * correctness can only be checked against a live database is a roster whose
   * edge cases never get checked.
   */
  foldRoster(timeline: readonly TimelineEvent[], nowMs: number): JoinedHumansRoster {
    const byKey = new Map<string, JoinedHuman>();

    const upsert = (
      humanActorId: string,
      displayName: string,
      kind: ParticipantKind,
      atMs: number,
    ): JoinedHuman | undefined => {
      if (!humanActorId) return undefined;
      // ⚠️ THE HUMANS-ONLY INVARIANT, ENFORCED AT THE ONE PLACE A ROSTER ENTRY
      // IS MINTED. Both call sites below already screen `kind`, and this looks
      // redundant next to them — it is not. `voterKey` would key an agent under
      // `agent:` and the entry would land in `members`, and therefore in
      // FR-030's DENOMINATOR, which is precisely the thing FR-025/FR-030 say
      // agents are excluded from entirely. A guard on every reader is a guard
      // that a future reader forgets; this one cannot be bypassed by adding a
      // third branch to the fold.
      if (kind === 'agent') return undefined;
      const actor: ActorRef = { humanActorId, agentInstanceId: '', displayName, kind };
      const key = voterKey(actor);
      const existing = byKey.get(key);
      if (existing) {
        existing.lastActiveMs = Math.max(existing.lastActiveMs, atMs);
        if (displayName && existing.displayName === 'Participant') existing.displayName = displayName;
        return existing;
      }
      const created: JoinedHuman = {
        voterKey: key,
        humanActorId,
        displayName: displayName || 'Participant',
        kind,
        joinedAtMs: atMs,
        lastActiveMs: atMs,
        left: false,
        leaseLive: false,
      };
      byKey.set(key, created);
      return created;
    };

    for (const event of timeline) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const atMs = ms(event.occurredAt);

      if (event.type === JOINED || event.type === LEFT) {
        // The edge path. NOTE the difference from `projectPresence`: an
        // `agentInstanceId` is NOT required here. This roster is of HUMANS, and
        // requiring the pair is precisely what makes the existing projection
        // unable to see a web-only investigator.
        const humanActorId = str(payload.humanActorId);
        const kind = (payload.kind as ParticipantKind | undefined) ?? 'member';
        // An agent's own join is not a human joining. `voterKey` would key it
        // under `agent:` anyway, but excluding it here keeps the roster's
        // meaning legible rather than incidental.
        if (kind === 'agent') continue;
        const entry = upsert(humanActorId, str(payload.displayName), kind, atMs);
        if (entry && event.type === LEFT) {
          entry.left = true;
          entry.lastActiveMs = Math.max(entry.lastActiveMs, atMs);
        } else if (entry) {
          // A re-join after a leave puts them back in the room. The log is
          // append-only, so this is the only way back.
          entry.left = false;
        }
        continue;
      }

      // THE WEB-ONLY HUMAN, and the reason this roster exists. Any event a human
      // AUTHORED is durable proof they were in the room, whether or not they
      // ever ran an edge agent. `actorType`/`actorId` are stamped by
      // `IncidentsService.appendEventInTx` on every append, so this needs no new
      // event type and no new write path.
      if (event.actorType === 'human' && event.actorId) {
        // ⚠️ `actorType: 'human'` IS ATTRIBUTION, NOT KIND, AND THE DIFFERENCE
        // IS A QUORUM BUG.
        //
        // `ParticipantActorService.resolve` → `EdgeService.resolveAgentActor`
        // returns `kind: 'agent'` on the OWNING HUMAN'S `humanActorId` — that is
        // the whole point of #249, and `proposals.service.ts`'s `stamp(actor)`
        // writes that `kind: 'agent'` onto a `proposal.signal` whose row-level
        // `actorType` is `human` and whose `actorId` is the person's own id,
        // because an agent acts on a session its owner handed it. Vetting and
        // admission writes take the same path.
        //
        // Taking `kind` straight off the payload here therefore minted a SECOND,
        // PHANTOM roster entry for that person, keyed `agent:<humanActorId>`
        // (`voterKey` falls back to the human id when no `agentInstanceId` is in
        // scope — and none is, `upsert` passes `''`). It counted in `members`
        // and so in FR-030's denominator, so every signal a human's agent posted
        // INFLATED the human-majority requirement it is not allowed to touch at
        // all (FR-025/FR-030: agents excluded from quorum entirely). The same
        // line let a STANDALONE agent participant — `resolveIdentity` gives an
        // unknown, non-member id `kind: 'agent'` — into the human roster through
        // any contribution it made.
        //
        // NOT refreshed-but-not-created either: letting an agent's activity keep
        // its absent owner's lease alive would be the same rule pointed the
        // other way — an agent holding a sleeping human in the denominator,
        // making a majority harder to reach with no human behind it. The lease
        // is evidence about a PERSON. An agent-authored event is not that
        // evidence, so it moves nothing here.
        const kind = (payload.kind as ParticipantKind | undefined) ?? 'member';
        if (kind === 'agent') continue;
        const entry = upsert(event.actorId, str(payload.displayName), kind, atMs);
        // Authoring something does NOT un-leave you: somebody who left and then
        // had a late-arriving event attributed to them is still gone.
        if (entry && entry.left) entry.lastActiveMs = Math.max(entry.lastActiveMs, atMs);
      }
    }

    const members: JoinedHuman[] = [];
    for (const entry of byKey.values()) {
      entry.leaseLive = nowMs - entry.lastActiveMs <= HEARTBEAT_LEASE_MS;
      if (!entry.left) members.push(entry);
    }
    members.sort((a, b) => a.joinedAtMs - b.joinedAtMs || a.voterKey.localeCompare(b.voterKey));

    return {
      members,
      denominator: members.filter((m) => m.leaseLive),
      asOfMs: nowMs,
    };
  }

  /**
   * The lease-expiry TRANSITIONS between two moments — THE single liveness
   * signal, with two consumers (see the file header).
   *
   * Expressed as a transition rather than as a state so a consumer can act
   * ONCE: T220 releases a claim on the expiry, not on every subsequent request
   * that still finds the lease expired. Both moments are computed from the same
   * fold of the same durable timeline, so the two consumers can never be looking
   * at different rosters.
   */
  async leaseExpiries(
    tenantId: string,
    incidentId: string,
    sinceMs: number,
    nowMs: number = Date.now(),
  ): Promise<LeaseExpiry[]> {
    const timeline = await this.incidents.getTimelineByTenant(tenantId, incidentId);
    const before = this.foldRoster(timeline, sinceMs);
    const after = this.foldRoster(timeline, nowMs);
    const wasLive = new Set(before.denominator.map((m) => m.voterKey));
    const isLive = new Set(after.denominator.map((m) => m.voterKey));
    return after.members
      .filter((m) => wasLive.has(m.voterKey) && !isLive.has(m.voterKey))
      .map((m) => ({
        voterKey: m.voterKey,
        humanActorId: m.humanActorId,
        expiredAtMs: m.lastActiveMs + HEARTBEAT_LEASE_MS,
      }));
  }

  /**
   * FR-030's simple majority OF CURRENTLY-JOINED HUMANS.
   *
   * Here rather than in a caller, so "the denominator" has exactly one
   * definition. `Math.floor(n / 2) + 1` — a strict majority, so 5 joined needs
   * 3 and 4 joined needs 3, never a tie that resolves itself.
   *
   * ⚠️ DELEGATES TO `libs/vetting`'s `requiredForMajority` (Landfall Edge T102)
   * RATHER THAN CARRYING ITS OWN COPY. `decideProposal` has to apply the same
   * rule to answer accepted/rejected/pending, and this method has to apply it to
   * report the denominator a panel renders as "n of m humans voted". Two
   * expressions of "what counts as a majority" is the same class of drift
   * `quorum.ts`'s own extraction exists to prevent — and it would surface as a
   * proposal the UI shows one vote short of a verdict that the server has
   * already decided, which nobody would read as a bug.
   */
  requiredForMajority(denominatorSize: number): number {
    return requiredForMajority(denominatorSize);
  }
}
