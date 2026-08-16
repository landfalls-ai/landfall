// edge.service.ts — server-side consolidation for edge agents (feature 006).
//
// Members join one incident with their own edge agent and consolidate onto the
// SINGLE shared incident timeline via IncidentsService (event-sourced, RLS,
// realtime fan-out reused). humanActorId ALWAYS comes from the verified session
// (passed by the controller, never the body). Presence + the activity summary are
// projected from the timeline by @landfall/edge-consolidation — no mutable store.
import { BadRequestException, ConflictException, forwardRef, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  contributionEvent,
  describe as describeActivity,
  joinedEvent,
  leftEvent,
  sanitizeDisplayName,
  type ActorRef,
  type ContributionKind,
  type ParticipantKind,
} from '@landfall/edge-consolidation';
import { PrismaService, withTenant } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { RoomStateService } from './room-state.port';

const CONTRIBUTION_KINDS: ReadonlySet<string> = new Set(['finding', 'query', 'hypothesis', 'action', 'widget']);

@Injectable()
export class EdgeService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimePublisher,
    // Circular by construction — see room-state.port.ts's matching comment.
    @Inject(forwardRef(() => RoomStateService)) private readonly roomState: RoomStateService,
  ) {}

  /**
   * Resolve a human name + kind for a participant at event-write time (feature 024),
   * so the payload — and therefore every downstream reader — carries a name, never
   * a raw id. Members resolve from their profile (`User.displayName`, falling back to
   * the email local-part). A `guest:` pseudo-id or an unknown id resolves to a
   * guest/agent named by the sanitized label they supplied. Never returns the UUID.
   */
  private async resolveIdentity(
    humanActorId: string,
    labelRaw?: string,
  ): Promise<{ displayName: string; kind: ParticipantKind }> {
    const label = sanitizeDisplayName(labelRaw);
    if (humanActorId.startsWith('guest:')) {
      return { displayName: label || 'Guest', kind: 'guest' };
    }
    const user = await this.prisma.user.findUnique({ where: { id: humanActorId } }).catch(() => null);
    if (user) {
      const name = sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || 'Member';
      return { displayName: name, kind: 'member' };
    }
    // no matching member and not a guest → treat as a standalone agent identity
    return { displayName: label || 'Agent', kind: 'agent' };
  }

  /** A member joins with their edge agent; the server ISSUES a unique instance id. */
  async join(slug: string, incidentId: string, humanActorId: string, edgeAgentLabel?: string) {
    const agentInstanceId = randomUUID();
    const { displayName, kind } = await this.resolveIdentity(humanActorId, edgeAgentLabel);
    // feature 024 (FR-016/017): a participant is never admitted nameless. Members
    // and guests always resolve a name; a standalone agent MUST supply a real label.
    if (kind === 'agent' && !sanitizeDisplayName(edgeAgentLabel)) {
      throw new BadRequestException('an agent must join with a name/label');
    }
    const actor: ActorRef = { humanActorId, agentInstanceId, edgeAgentLabel, displayName, kind };
    const ev = joinedEvent(actor, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    // Feature 116: a fresh join is itself "activity" for presence purposes —
    // `projectPresence`'s own pre-116 fold set `status:'present'` on the join
    // event alone, with no heartbeat required; this preserves that so a
    // just-joined participant does not read as absent before their first
    // heartbeat or contribution.
    await this.touchPresence(slug, incidentId, actor);
    return { agentInstanceId, humanActorId, incidentId, displayName, kind };
  }

  /**
   * Feature 116 (US3, FR-001, research.md D1-D4): presence is EPHEMERAL — it no
   * longer appends a durable `edge.participant.heartbeat` event (a real
   * 3-edge-agent incident produced 2,006 of them out of 2,034 total events,
   * 98.6%). Instead it writes through `RoomStateService.setPresence` (Redis,
   * best-effort) and broadcasts a live `presence.updated` realtime event — the
   * SAME ephemeral-broadcast shape feature 048's `voice.partial` already uses.
   * `join()`/`leave()` are UNCHANGED durable events (FR-002).
   *
   * `touchPresence` is also called from `contribute()` below — the pre-116
   * `projectPresence` fold treated ANY `edge.*` event (not only heartbeats) as
   * activity, and this preserves that rather than silently narrowing it.
   */
  async heartbeat(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string, doing?: string) {
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    await this.touchPresence(slug, incidentId, actor, doing);
    return { ok: true };
  }

  private async touchPresence(slug: string, incidentId: string, actor: ActorRef, doing?: string): Promise<void> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const nowMs = Date.now();
    await this.roomState.setPresence(tenantId, incidentId, actor, nowMs, doing);
    const live = await this.roomState.listPresence(tenantId, incidentId, nowMs);
    this.realtime.publishPresenceUpdated(tenantId, incidentId, live);
  }

  async leave(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string) {
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    const ev = leftEvent(actor, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true };
  }

  /** Consolidate a contribution. `action` is stored propose-only (no execution).
   * Feature 116: also touches presence (see `touchPresence`'s own comment on
   * `heartbeat` — a contribution is activity too, matching pre-116 behavior). */
  async contribute(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string, kind: string, body: Record<string, unknown>) {
    if (!CONTRIBUTION_KINDS.has(kind)) throw new BadRequestException(`unknown contribution kind "${kind}"`);
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    const ev = contributionEvent(actor, new Date().toISOString(), kind as ContributionKind, body);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    // Feature 116: the SAME description text projectActivitySummary's own fold
    // has always derived for this event type — see describeActivity's header.
    await this.touchPresence(slug, incidentId, actor, describeActivity(ev.type, ev.payload));
    return { ok: true, type: ev.type };
  }

  /**
   * THE server-side proof that an AGENT — not the human whose session token it
   * holds — is the one acting (feature 200/#249).
   *
   * Everything about the answer is derived here: the human comes from the
   * verified session, the instance id is checked against a real
   * `edge.participant.joined` for THIS incident, and the display name + label
   * are read off that join event rather than off the request. The caller
   * supplies one opaque id and gets back an attributed actor; it cannot assert
   * a name, a human, or a kind.
   *
   * `kind` is forced to `'agent'`, overriding the kind recorded at join. That is
   * not cosmetic and it is the whole point of this method. `join` resolves the
   * kind of the PERSON who owns the agent — `'member'` for a member's Claude
   * Code — which is right for presence ("Ada's agent is here") and catastrophic
   * for a quorum: `voterKey()` would key the vote on the human, and
   * `isAgentActor()` would report false, so an agent voting alone would satisfy
   * `meetsCorroborationQuorum`'s human requirement and could quarantine or admit
   * with no human anywhere in the chain. Forcing it here makes the vote key
   * `agent:<instance>`, distinct from its owner's own vote and never counted as
   * a human one.
   */
  async resolveAgentActor(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
  ): Promise<ActorRef> {
    const granted = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    return { ...granted, kind: 'agent' };
  }

  /**
   * Feature 116 (T027): reads LIVE state via `RoomStateService.presenceWithFallback`
   * instead of folding `projectPresence` over the timeline — that fold's
   * staleness signal was derived from `edge.participant.heartbeat` events,
   * which no longer exist (US3). The RETURN SHAPE is unchanged (`{participants:
   * Presence[]}`), so `apps/web`'s API client needs no change.
   *
   * A participant the presence store currently knows about maps `active` to
   * `present`/`away`; one known only from the durable join event (presence
   * unreachable, or simply expired) maps to `away` — honest uncertainty, never
   * a fabricated `present`. A participant who has LEFT (a durable
   * `edge.participant.left` event with no live entry) is no longer listed at
   * all, rather than shown as a lingering `left` chip — a deliberate, small
   * behavior change from the pre-116 projection, recorded here rather than
   * silently made.
   */
  async getPresence(slug: string, incidentId: string) {
    const participants = await this.roomState.presenceWithFallback(slug, incidentId);
    return {
      participants: participants.map((p) => ({
        humanActorId: p.humanActorId,
        agentInstanceId: p.agentInstanceId,
        edgeAgentLabel: p.edgeAgentLabel,
        displayName: p.displayName,
        kind: p.kind,
        status: (p.active ? 'present' : 'away') as 'present' | 'away',
      })),
    };
  }

  /** Feature 116 (T027): same live source as `getPresence`, filtered to
   * participants who currently have a recorded activity string. `agentInstanceId`
   * is included — the pre-116 `ActivitySummaryItem` shape always carried it,
   * even though `apps/web`'s own trimmed client-side `Activity` type does not
   * read it; this endpoint's HTTP contract is unchanged either way. */
  async getSummary(slug: string, incidentId: string) {
    const participants = await this.roomState.presenceWithFallback(slug, incidentId);
    return {
      items: participants
        .filter((p) => typeof p.doing === 'string' && p.doing.length > 0)
        .map((p) => ({
          humanActorId: p.humanActorId,
          agentInstanceId: p.agentInstanceId,
          edgeAgentLabel: p.edgeAgentLabel,
          displayName: p.displayName,
          kind: p.kind,
          doing: p.doing as string,
        })),
    };
  }

  // ---- internals ----

  /**
   * Verify the (humanActorId, agentInstanceId) grant exists for THIS incident: a
   * matching `edge.participant.joined` must be present. This enforces the grant is
   * incident-scoped (INV-3) and the instance id is real for this member (INV-2);
   * humanActorId itself is trusted from the session (INV-1).
   *
   * Feature 116 (research.md D5): a TARGETED query for `edge.participant.joined`
   * rows only, instead of loading and JS-scanning the whole timeline. `joined`
   * events are rare (one per participant per incident, never appended on every
   * tool call the way heartbeats used to be), so this is a large read-cost
   * reduction with byte-identical semantics — the match itself (comparing the
   * JSON payload's `humanActorId`/`agentInstanceId`) still happens in JS.
   */
  private async grant(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string): Promise<ActorRef> {
    if (!agentInstanceId) throw new BadRequestException('agentInstanceId required');
    const tenantId = await this.incidents.resolveTenantId(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findMany({
        where: { incidentId, type: 'edge.participant.joined' },
        orderBy: { seq: 'asc' },
      }),
    );
    const joined = rows.find((e) => {
      const payload = (e.payload ?? {}) as Record<string, unknown>;
      return payload.humanActorId === humanActorId && payload.agentInstanceId === agentInstanceId;
    });
    if (!joined) throw new BadRequestException('unknown or unauthorized agent instance for this incident');
    const payload = (joined.payload ?? {}) as Record<string, unknown>;
    return {
      humanActorId,
      agentInstanceId,
      edgeAgentLabel: payload.edgeAgentLabel as string | undefined,
      // carry the name/kind resolved at join time onto every subsequent event (feature 024)
      displayName: payload.displayName as string | undefined,
      kind: payload.kind as ParticipantKind | undefined,
    };
  }

  /**
   * Feature 116 (research.md D5): the `_max: { seq: true }` aggregate idiom
   * already used in `selfmon.service.ts`/`pagerduty.service.ts`, instead of
   * loading every row to fold `Math.max` in JS. The existing P2002-retry loop
   * is UNCHANGED — this is a read-cost fix, not a concurrency-model change
   * (a `pg_advisory_xact_lock` was considered and rejected; every existing
   * lock site in this codebase serializes a DECISION, not seq allocation,
   * which the `UNIQUE(incident_id, seq)` constraint + retry already handles
   * correctly).
   */
  private async nextSeq(slug: string, incidentId: string): Promise<number> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.aggregate({ where: { incidentId }, _max: { seq: true } }),
    );
    const max = row._max.seq;
    return max === null || max === undefined ? 0 : Number(max) + 1;
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const expectedSeq = await this.nextSeq(slug, incidentId);
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer took that seq — re-read + retry
        throw e;
      }
    }
    throw new ConflictException('could not append edge event after retries');
  }
}
