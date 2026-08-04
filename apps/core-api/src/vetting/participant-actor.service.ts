// participant-actor.service.ts — THE ONE PLACE a vetting/claims write decides
// who is speaking (#249, story #200).
//
// Before this existed, `VettingService` and `AdmissionService` each carried a
// private, byte-identical `actorFor(humanActorId)` that resolved every caller to
// a HUMAN. That was correct for the web, and wrong for the edge: an edge session
// is a credential a member hands to their local coding agent, and both guards
// already admit it on these routes (the SessionAuthGuard pins it to its one
// incident, and the PoliciesGuard honours an incident-scoped session as a
// participant grant). So an agent's vote was already reaching the tally — as a
// HUMAN vote, keyed on its owner.
//
// That is precisely the failure `quorum.ts` exists to make impossible: with
// `kind: 'member'`, `isAgentActor()` reports false and an agent voting alone
// satisfies `meetsCorroborationQuorum`'s human requirement, so a single agent
// could quarantine a finding or admit a causal claim with no human in the chain
// at all. The structural guard was intact; what reached it was mislabelled.
//
// ── How an agent is recognised ──────────────────────────────────────────────
//
// By its GRANT, not by its token. That distinction is load-bearing, because the
// token cannot answer the question: an agent joining through the 021 magic link
// and a human guest joining through the 037 incident-share link both redeem to a
// byte-identical `aud: landfall-edge` session carrying `kind: 'guest'`. Keying
// "is this an agent?" on the edge scope would therefore reclassify every human
// guest as an agent and silently stop their votes counting as human — the same
// class of bug as the one above, pointed the other way.
//
// What DOES distinguish them is feature 006's grant: a `edge.participant.joined`
// on this incident's timeline matching (humanActorId, agentInstanceId). A human
// in a browser has none and sends none. So:
//
//   agentInstanceId present → verified against the grant → kind: 'agent'
//   agentInstanceId absent  → the human path, exactly as before
//
// ── The residual, stated plainly ────────────────────────────────────────────
//
// An agent that simply OMITS `agentInstanceId` is attributed to its owning
// human. This is not a hole opened here — it is the standing property of the
// whole edge surface (feature 006, INV-1: `humanActorId` is trusted from the
// session, and an agent holding a delegated session can already post findings
// as its human). Closing it needs the token itself to say "an agent holds me" —
// a `for: 'agent'` claim minted at redeem time — which changes the token family
// and the CLI contract, and is deliberately out of scope here. Recorded rather
// than papered over.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { sanitizeDisplayName, type ActorRef, type ParticipantKind } from '@landfall/edge-consolidation';
import { PrismaService } from '@landfall/persistence';
import { EdgeService } from '../edge/edge.service';

@Injectable()
export class ParticipantActorService {
  constructor(
    private readonly edge: EdgeService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Resolve the acting participant for a vetting/claims write.
   *
   * `humanActorId` is ALWAYS the verified session subject. `agentInstanceId` is
   * the only thing taken from the request body, and it is not an identity claim:
   * it is checked against the timeline grant for this incident, so an id that
   * was never issued — or was issued to a different human, or on a different
   * incident — is refused rather than believed.
   */
  async resolve(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId?: string,
  ): Promise<ActorRef> {
    const instance = typeof agentInstanceId === 'string' ? agentInstanceId.trim() : '';
    if (instance) {
      return this.edge.resolveAgentActor(slug, incidentId, humanActorId, instance);
    }
    const { displayName, kind } = await this.resolveIdentity(humanActorId);
    return { humanActorId, agentInstanceId: '', displayName, kind };
  }

  /**
   * Refuse an agent on a decision reserved for a human: 029's restore/override
   * (FR-008/FR-009) and 034's override/tighten.
   *
   * Both controllers' headers used to say these were "human-gated by
   * construction — there is no agent session, so only a member reaches this
   * handler". That was never true once edge sessions were admitted: an agent
   * could call override and have the reversal recorded as its owner's human
   * decision, beating the very tally the quorum computed. The gate is now an
   * actual check, on the resolved actor, at the one place the actor is resolved.
   */
  assertHumanDecision(actor: ActorRef, what: string): void {
    if (actor.kind === 'agent') {
      throw new ForbiddenException(`${what} is a human decision — an agent may take a position, not decide`);
    }
  }

  /**
   * A human name + kind at write time (feature 024), so the payload — and every
   * downstream reader and every admission decision — carries a name and a
   * trustworthy kind, never a raw id and never a client's claim about itself.
   *
   * Lifted verbatim from the two private copies it replaces.
   */
  private async resolveIdentity(humanActorId: string): Promise<{ displayName: string; kind: ParticipantKind }> {
    if (humanActorId.startsWith('guest:')) return { displayName: 'Guest', kind: 'guest' };
    const user = await this.prisma.user.findUnique({ where: { id: humanActorId } }).catch(() => null);
    if (user) {
      const name = sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || 'Member';
      return { displayName: name, kind: 'member' };
    }
    return { displayName: 'Member', kind: 'member' };
  }
}
