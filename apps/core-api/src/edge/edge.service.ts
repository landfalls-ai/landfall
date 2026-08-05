// edge.service.ts — server-side consolidation for edge agents (feature 006).
//
// Members join one incident with their own edge agent and consolidate onto the
// SINGLE shared incident timeline via IncidentsService (event-sourced, RLS,
// realtime fan-out reused). humanActorId ALWAYS comes from the verified session
// (passed by the controller, never the body). Presence + the activity summary are
// projected from the timeline by @landfall/edge-consolidation — no mutable store.
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  contributionEvent,
  heartbeatEvent,
  joinedEvent,
  leftEvent,
  projectActivitySummary,
  projectPresence,
  sanitizeDisplayName,
  type ActorRef,
  type ContributionKind,
  type EdgeTimelineEvent,
  type ParticipantKind,
} from '@landfall/edge-consolidation';
import { PrismaService } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';

const CONTRIBUTION_KINDS: ReadonlySet<string> = new Set(['finding', 'query', 'hypothesis', 'action', 'widget']);

@Injectable()
export class EdgeService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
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
    return { agentInstanceId, humanActorId, incidentId, displayName, kind };
  }

  async heartbeat(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string, doing?: string) {
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    const ev = heartbeatEvent(actor, new Date().toISOString(), doing);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true };
  }

  async leave(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string) {
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    const ev = leftEvent(actor, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { ok: true };
  }

  /** Consolidate a contribution. `action` is stored propose-only (no execution). */
  async contribute(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string, kind: string, body: Record<string, unknown>) {
    if (!CONTRIBUTION_KINDS.has(kind)) throw new BadRequestException(`unknown contribution kind "${kind}"`);
    const actor = await this.grant(slug, incidentId, humanActorId, agentInstanceId);
    const ev = contributionEvent(actor, new Date().toISOString(), kind as ContributionKind, body);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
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

  async getPresence(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    return { participants: projectPresence(tl, Date.now()) };
  }

  async getSummary(slug: string, incidentId: string) {
    const tl = await this.timeline(slug, incidentId);
    return { items: projectActivitySummary(tl, Date.now()) };
  }

  // ---- internals ----

  private async timeline(slug: string, incidentId: string): Promise<EdgeTimelineEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  /**
   * Verify the (humanActorId, agentInstanceId) grant exists for THIS incident: a
   * matching `edge.participant.joined` must be present. This enforces the grant is
   * incident-scoped (INV-3) and the instance id is real for this member (INV-2);
   * humanActorId itself is trusted from the session (INV-1).
   */
  private async grant(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string): Promise<ActorRef> {
    if (!agentInstanceId) throw new BadRequestException('agentInstanceId required');
    const tl = await this.timeline(slug, incidentId);
    const joined = tl.find(
      (e) => e.type === 'edge.participant.joined' && e.payload.humanActorId === humanActorId && e.payload.agentInstanceId === agentInstanceId,
    );
    if (!joined) throw new BadRequestException('unknown or unauthorized agent instance for this incident');
    return {
      humanActorId,
      agentInstanceId,
      edgeAgentLabel: joined.payload.edgeAgentLabel as string | undefined,
      // carry the name/kind resolved at join time onto every subsequent event (feature 024)
      displayName: joined.payload.displayName as string | undefined,
      kind: joined.payload.kind as ParticipantKind | undefined,
    };
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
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
