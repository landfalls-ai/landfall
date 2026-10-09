// attention.spec.ts — the per-participant attention projection (task #250).
//
// The ticket's Done-when is "the projection is pure, tested, and returns stable
// results for the same timeline", so purity and stability are asserted directly
// (repeated calls, shuffled input, no wall-clock read) rather than assumed from
// the absence of I/O. The rest covers the three lettered criteria and the two
// safety properties the module header commits to: a participant never sees their
// own claim in `votesAwaited`, and flagged content is never echoed back.
import {
  DEFAULT_NEARING_RATIO,
  KIND_POLICIES,
  agentMayReadClaim,
  projectAttention,
  waitingForPeopleText,
  type ActorRef,
  type VettingEvent,
} from '../src';

const T0 = '2026-08-04T00:00:00.000Z';

const alice: ActorRef = { humanActorId: 'u-alice', agentInstanceId: '', displayName: 'Alice', kind: 'member' };
const bob: ActorRef = { humanActorId: 'u-bob', agentInstanceId: '', displayName: 'Bob', kind: 'member' };
const carol: ActorRef = { humanActorId: 'u-carol', agentInstanceId: '', displayName: 'Carol', kind: 'member' };
/** An agent DELEGATED by Alice — same human, different voter. */
const aliceAgent: ActorRef = { humanActorId: 'u-alice', agentInstanceId: 'ai-1', displayName: 'Alice · claude', kind: 'agent' };

let seq = 0;
function ev(type: string, payload: Record<string, unknown>, at = T0): VettingEvent {
  return { seq: seq++, type, occurredAt: at, payload: { at, ...payload } };
}
function reset() {
  seq = 0;
}

function stage(actor: ActorRef, statement: string, extra: Record<string, unknown> = {}, at = T0) {
  return ev('claim.staged', { claimClass: 'causal', statement, ...actor, ...extra }, at);
}
function position(actor: ActorRef, claimSeq: number, position: 'corroborate' | 'contest', at = T0) {
  return ev(position === 'contest' ? 'claim.contested' : 'claim.corroborated', { claimSeq, position, ...actor }, at);
}
/** A flaggable item posted by `actor`. Uses the shared counter so no fixture
 * ever hands the projection two events with the same seq. */
function finding(actor: ActorRef, extra: Record<string, unknown> = {}, at = T0) {
  return ev('edge.finding', { ...actor, ...extra }, at);
}
function flag(actor: ActorRef, targetSeq: number, reason: string, targetKind = 'finding', at = T0) {
  return ev('context.flagged', { targetSeq, targetKind, reason, ...actor }, at);
}
function vote(actor: ActorRef, targetSeq: number, stance: 'concur' | 'dissent', at = T0) {
  return ev('context.voted', { targetSeq, stance, ...actor }, at);
}

describe('projectAttention', () => {
  beforeEach(reset);

  // ---- (a) claims awaiting this participant's position ---------------------

  describe('(a) votesAwaited', () => {
    it("lists a staged claim the participant has not answered, and names its author", () => {
      const tl = [stage(bob, 'the origin rolled back')];
      const out = projectAttention(tl, alice);

      expect(out.votesAwaited).toHaveLength(1);
      expect(out.votesAwaited[0]).toMatchObject({
        claimSeq: 0,
        statement: 'the origin rolled back',
        authoredBy: 'Bob',
        authorIsAgent: false,
        positionsSoFar: 0,
      });
      expect(out.counts.votesAwaited).toBe(1);
    });

    it('never asks a participant to vote on their OWN claim', () => {
      const tl = [stage(alice, 'mine')];
      expect(projectAttention(tl, alice).votesAwaited).toHaveLength(0);
      // ...but it is still Bob's to answer.
      expect(projectAttention(tl, bob).votesAwaited).toHaveLength(1);
    });

    it('drops a claim once the participant has taken a position, either way', () => {
      const tl = [stage(bob, 'x'), position(alice, 0, 'corroborate')];
      expect(projectAttention(tl, alice).votesAwaited).toHaveLength(0);

      reset();
      const contested = [stage(bob, 'x'), position(alice, 0, 'contest')];
      expect(projectAttention(contested, alice).votesAwaited).toHaveLength(0);
    });

    it("counts someone else's position without clearing the participant's own", () => {
      const tl = [stage(bob, 'x'), position(carol, 0, 'corroborate')];
      const out = projectAttention(tl, alice);
      expect(out.votesAwaited).toHaveLength(1);
      expect(out.votesAwaited[0].positionsSoFar).toBe(1);
    });

    it('treats a delegated agent as a DISTINCT voter from its owning human', () => {
      // The agent answering must not silently discharge Alice's own vote — the
      // human requirement in quorum.ts is exactly what that would defeat.
      const tl = [stage(bob, 'x'), position(aliceAgent, 0, 'corroborate')];
      expect(projectAttention(tl, alice).votesAwaited).toHaveLength(1);
      expect(projectAttention(tl, aliceAgent).votesAwaited).toHaveLength(0);
    });

    it('does not ask for a position on an admitted or withdrawn claim', () => {
      const tl = [
        stage(bob, 'admitted'),
        ev('claim.admitted', { claimSeq: 0, trigger: 'human-override', ...carol }),
        stage(bob, 'gone'),
        ev('claim.withdrawn', { claimSeq: 2, ...bob }),
      ];
      expect(projectAttention(tl, alice).votesAwaited).toHaveLength(0);
    });

    it('carries the claim\'s own shortfall rather than restating the bar', () => {
      const out = projectAttention([stage(bob, 'x')], alice);
      expect(out.votesAwaited[0].shortfall?.text).toBeTruthy();
    });

    it('is empty when the gate is OFF, because nothing is actually waiting', () => {
      const tl = [stage(bob, 'x')];
      const out = projectAttention(tl, alice, { admission: { gateEnabled: false } });
      expect(out.votesAwaited).toHaveLength(0);
      expect(out.counts.total).toBe(0);
    });
  });

  // ---- (b) own context that was later flagged ------------------------------

  describe('(b) flaggedOwnContext', () => {
    it('reports an item the participant POSTED once someone flags it', () => {
      const tl = [
        finding(alice, { text: 'cache is cold' }),
        flag(bob, 0, 'that graph is the staging cluster'),
      ];
      const out = projectAttention(tl, alice);

      expect(out.flaggedOwnContext).toHaveLength(1);
      expect(out.flaggedOwnContext[0]).toMatchObject({
        targetSeq: 0,
        state: 'flagged',
        relation: 'authored',
        reason: 'that graph is the staging cluster',
        citedByClaimSeqs: [],
      });
      // ...and it is nobody else's attention.
      expect(projectAttention(tl, carol).flaggedOwnContext).toHaveLength(0);
    });

    it('reports an item the participant CITED in a claim of their own', () => {
      const tl = [
        finding(bob),
        stage(alice, 'therefore the origin', { provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'q' }] }),
        flag(carol, 0, 'wrong dashboard'),
      ];
      const out = projectAttention(tl, alice);

      expect(out.flaggedOwnContext).toHaveLength(1);
      expect(out.flaggedOwnContext[0]).toMatchObject({ relation: 'cited', citedByClaimSeqs: [1] });
    });

    it('marks an item both posted AND cited by the same participant', () => {
      const tl = [
        finding(alice),
        stage(alice, 'building on my own finding', { provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'q' }] }),
        flag(bob, 0, 'nope'),
      ];
      expect(projectAttention(tl, alice).flaggedOwnContext[0].relation).toBe('authored-and-cited');
    });

    it('follows the item into quarantine and reports the carrying reason', () => {
      const tl = [
        finding(alice),
        flag(bob, 0, 'measured the wrong region'),
        vote(bob, 0, 'concur'),
        vote(carol, 0, 'concur'),
      ];
      const out = projectAttention(tl, alice);
      expect(out.flaggedOwnContext[0]).toMatchObject({
        state: 'quarantined',
        reason: 'measured the wrong region',
        concur: 2,
        dissent: 0,
      });
    });

    it('drops the item once a human restores it — a settled outcome awaits nothing', () => {
      const tl = [
        finding(alice),
        flag(bob, 0, 'nope'),
        ev('context.restored', { targetSeq: 0, ...carol }),
      ];
      expect(projectAttention(tl, alice).flaggedOwnContext).toHaveLength(0);
    });

    it('NEVER echoes the flagged item\'s own content back to the reader', () => {
      // 029/034 hide flagged material from agent context and #198/#247 closed the
      // edge read that leaked it. An attention feed must not re-open that hole.
      const secret = 'PROD_DB_PASSWORD=hunter2';
      const tl = [
        finding(alice, { text: secret, summary: secret }),
        flag(bob, 0, 'contains a credential'),
      ];
      const out = projectAttention(tl, alice);
      expect(out.flaggedOwnContext).toHaveLength(1);
      expect(JSON.stringify(out)).not.toContain(secret);
    });
  });

  // ---- (c) claims nearing the freshness/decay deadline ---------------------

  describe('(c) expiringClaims', () => {
    const HOUR = 3_600_000;
    const decay = { policy: { ...KIND_POLICIES.incident, freshnessMs: HOUR } };
    const noDecay = { policy: { ...KIND_POLICIES.incident, freshnessMs: null } };

    it('is empty when the policy has no decay window', () => {
      // `KIND_POLICIES.incident` ships a 30-minute window, so "no decay" is the
      // explicit null, not the default.
      const tl = [stage(alice, 'x')];
      const out = projectAttention(tl, alice, { admission: noDecay, now: '2026-08-04T09:00:00.000Z' });
      expect(out.expiringClaims).toHaveLength(0);
    });

    it('is empty without an injected clock — it never reads the wall clock', () => {
      const tl = [stage(alice, 'x')];
      expect(projectAttention(tl, alice, { admission: decay }).expiringClaims).toHaveLength(0);
    });

    it('stays quiet while the claim is comfortably fresh', () => {
      const tl = [stage(alice, 'x')];
      // Half the window gone — under the 0.75 ratio.
      const out = projectAttention(tl, alice, { admission: decay, now: '2026-08-04T00:30:00.000Z' });
      expect(out.expiringClaims).toHaveLength(0);
    });

    it('raises the participant\'s OWN claim once it passes the nearing ratio', () => {
      const tl = [stage(alice, 'x')];
      const out = projectAttention(tl, alice, { admission: decay, now: '2026-08-04T00:50:00.000Z' });

      expect(out.expiringClaims).toHaveLength(1);
      expect(out.expiringClaims[0]).toMatchObject({ claimSeq: 0, relation: 'authored', stale: false });
      expect(out.expiringClaims[0].expiresInMs).toBe(10 * 60_000);
    });

    it('keeps an already-expired claim in the list, marked stale', () => {
      const tl = [stage(alice, 'x')];
      const out = projectAttention(tl, alice, { admission: decay, now: '2026-08-04T02:00:00.000Z' });
      expect(out.expiringClaims[0]).toMatchObject({ stale: true });
      expect(out.expiringClaims[0].expiresInMs).toBeLessThan(0);
    });

    it("raises someone else's claim the participant CORROBORATED, and leaves one they only contested alone (feature 20260904-095747, D8)", () => {
      const corroborated = [stage(bob, 'x'), position(alice, 0, 'corroborate')];
      const yes = projectAttention(corroborated, alice, { admission: decay, now: '2026-08-04T00:50:00.000Z' });
      expect(yes.expiringClaims[0]).toMatchObject({ relation: 'corroborated' });
      // A contest is an answer, not an obligation: nothing is waiting on alice.
      const second = stage(bob, 'x');
      const contested = [second, position(alice, second.seq!, 'contest')];
      const no = projectAttention(contested, alice, { admission: decay, now: '2026-08-04T00:50:00.000Z' });
      expect(no.expiringClaims).toHaveLength(0);
      expect(no.counts.total).toBe(0);
    });

    it('leaves a claim the participant is unconnected to alone', () => {
      const tl = [stage(bob, 'x')];
      const out = projectAttention(tl, carol, { admission: decay, now: '2026-08-04T00:50:00.000Z' });
      expect(out.expiringClaims).toHaveLength(0);
    });

    it('honours a custom nearing ratio and ignores a nonsense one', () => {
      const tl = [stage(alice, 'x')];
      const at50 = '2026-08-04T00:30:00.000Z';
      expect(projectAttention(tl, alice, { admission: decay, now: at50, nearingRatio: 0.25 }).expiringClaims).toHaveLength(1);
      for (const bad of [0, -1, 2, Number.NaN, undefined]) {
        const out = projectAttention(tl, alice, { admission: decay, now: at50, nearingRatio: bad as number });
        expect(out.expiringClaims).toHaveLength(0); // fell back to the 0.75 default
      }
      expect(DEFAULT_NEARING_RATIO).toBe(0.75);
    });
  });

  // ---- an AGENT reader is held to the admission gate (2026-09-29) ----------
  //
  // The gate keeps a staged claim out of every other agent's brief, updates
  // and search. The vote-request channel used to hand that same statement to
  // any agent asking what it owed, and the bridge prepends vote requests to the
  // agent's next tool result: the gate leaked through its own voting channel.

  describe('an agent reader', () => {
    const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' };
    const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi', kind: 'member' };
    const maya: ActorRef = { humanActorId: 'u-maya', agentInstanceId: '', displayName: 'Maya', kind: 'member' };
    const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-1', displayName: 'Dana', edgeAgentLabel: 'claude', kind: 'agent' };
    const danaOtherAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-2', displayName: 'Dana', edgeAgentLabel: 'codex', kind: 'agent' };
    const raviAgent: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'ai-ravi-1', displayName: 'Ravi', edgeAgentLabel: 'claude', kind: 'agent' };

    it("never hands an agent a teammate's staged statement, only a count", () => {
      const secret = 'the payments replica lost quorum at 14:02';
      const tl = [stage(ravi, secret)];
      const out = projectAttention(tl, danaAgent);

      expect(out.votesAwaited).toEqual([]);
      expect(out.waitingForPeople).toEqual({ count: 1, text: "1 finding from a teammate is waiting for a person's vote" });
      const wire = JSON.stringify(out);
      expect(wire).not.toContain(secret);
      expect(wire).not.toContain('Ravi');
      // Nothing to act on, so nothing is counted toward what the agent owes.
      expect(out.counts).toEqual({ votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 });
    });

    it("holds another human's AGENT claim back the same way, and says how many are waiting", () => {
      const tl = [stage(raviAgent, 'r1'), stage(maya, 'm1')];
      const out = projectAttention(tl, danaAgent);
      expect(out.votesAwaited).toEqual([]);
      expect(out.waitingForPeople).toEqual({ count: 2, text: "2 findings from teammates are waiting for a person's vote" });
    });

    it('leaves a human reader exactly as it was: statement in, no count field', () => {
      const tl = [stage(ravi, 'the payments replica lost quorum')];
      const out = projectAttention(tl, dana);
      expect(out.votesAwaited.map((v) => v.statement)).toEqual(['the payments replica lost quorum']);
      expect('waitingForPeople' in out).toBe(false);
    });

    it("never asks the agent about a claim its own human staged: that claim needs someone else's vote", () => {
      const tl = [stage(dana, 'the deploy at 14:00 touched the pool size'), stage(ravi, 'held back')];
      const out = projectAttention(tl, danaAgent);
      expect(out.votesAwaited).toEqual([]);
      // Only the teammate's claim is waiting on people; the agent's own
      // person's claim is not something this agent is waiting on at all.
      expect(out.waitingForPeople?.count).toBe(1);
      expect(JSON.stringify(out)).not.toContain('held back');
      // The human is still not asked about their own claim, and is asked about Ravi's.
      expect(projectAttention(tl, dana).votesAwaited.map((v) => v.statement)).toEqual(['held back']);
    });

    it("never asks a person about a claim their own agent posted: that vote would be refused", () => {
      const tl = [stage(danaAgent, 'RDS CPU at 91%'), stage(ravi, 'replica lag')];
      expect(projectAttention(tl, dana).votesAwaited.map((v) => v.statement)).toEqual(['replica lag']);
    });

    it("counts only positions from outside the author's side in positionsSoFar", () => {
      const tl = [stage(dana, 'pool size'), position(danaAgent, 0, 'corroborate')];
      expect(projectAttention(tl, raviAgent).votesAwaited).toEqual([]); // held from Ravi's agent
      expect(projectAttention(tl, ravi).votesAwaited[0]?.positionsSoFar).toBe(0);
    });

    it("does not show one agent a claim a DIFFERENT agent of the same human staged (the brief's rule)", () => {
      const tl = [stage(danaOtherAgent, 'from the sibling session')];
      const out = projectAttention(tl, danaAgent);
      expect(out.votesAwaited).toEqual([]);
      expect(out.waitingForPeople?.count).toBe(1);
    });

    it('does not count a claim the agent already took a position on', () => {
      const tl = [stage(ravi, 'x'), position(danaAgent, 0, 'contest')];
      const out = projectAttention(tl, danaAgent);
      expect(out.votesAwaited).toEqual([]);
      expect('waitingForPeople' in out).toBe(false);
    });

    it("withholds its own human's claim once the room has quarantined it", () => {
      const tl = [
        stage(dana, 'wrong region'),
        flag(maya, 0, 'that graph is the staging cluster', 'finding'),
        ev('context.override', { targetSeq: 0, decision: 'quarantine', reason: 'staging, not prod', ...maya }),
      ];
      const out = projectAttention(tl, danaAgent);
      expect(out.votesAwaited).toEqual([]);
      expect(JSON.stringify(out)).not.toContain('wrong region');
    });

    it("drops a claim it cannot read from expiringClaims, even one it voted on", () => {
      const HOUR = 3_600_000;
      const decay = { policy: { ...KIND_POLICIES.incident, freshnessMs: HOUR } };
      const tl = [stage(ravi, 'voted on blind'), position(danaAgent, 0, 'corroborate')];
      const now = '2026-08-04T00:50:00.000Z';
      expect(projectAttention(tl, danaAgent, { admission: decay, now }).expiringClaims).toEqual([]);
      // The human who corroborated the same claim still sees it lapsing.
      reset();
      const human = [stage(ravi, 'voted on blind'), position(dana, 0, 'corroborate')];
      expect(projectAttention(human, dana, { admission: decay, now }).expiringClaims).toHaveLength(1);
    });

    // Feature 20260920-132909 (US2): with autonomous mode on, agents alone can
    // admit a plain observation once enough of them agree. They can only agree
    // with what they are shown, so the mode's voters are shown the observations.
    describe('while a person has switched autonomous mode on', () => {
      const lee: ActorRef = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee', kind: 'member' };
      const mayaAgent: ActorRef = { humanActorId: 'u-maya', agentInstanceId: 'ai-maya-1', displayName: 'Maya', edgeAgentLabel: 'codex', kind: 'agent' };
      const on = () => ev('admission.autonomous_mode.enabled', { ...lee });
      const observe = (actor: ActorRef, statement: string) => stage(actor, statement, { claimClass: 'observation' });

      it("asks every other agent about a teammate's staged observation, in full", () => {
        const tl = [on(), observe(raviAgent, 'checkout p95 rose to 4s at 14:02')];
        for (const reader of [danaAgent, mayaAgent]) {
          const out = projectAttention(tl, reader);
          expect(out.votesAwaited.map((v) => v.statement)).toEqual(['checkout p95 rose to 4s at 14:02']);
          expect('waitingForPeople' in out).toBe(false);
        }
      });

      it('still holds back anything above an observation, as a count', () => {
        const tl = [on(), stage(ravi, 'the pool resize caused it'), observe(ravi, 'pool size went from 50 to 5')];
        const out = projectAttention(tl, danaAgent);
        expect(out.votesAwaited.map((v) => v.statement)).toEqual(['pool size went from 50 to 5']);
        expect(out.waitingForPeople?.count).toBe(1);
        expect(JSON.stringify(out)).not.toContain('the pool resize caused it');
      });

      it("still never asks an agent about its own person's observation, or one the room quarantined", () => {
        const tl = [
          on(),
          observe(dana, 'dana saw the pool drain'),
          observe(ravi, 'wrong region'),
          ev('context.override', { targetSeq: 2, decision: 'quarantine', reason: 'staging, not prod', ...maya }),
        ];
        const out = projectAttention(tl, danaAgent);
        expect(out.votesAwaited).toEqual([]);
        expect(JSON.stringify(out)).not.toContain('wrong region');
      });

      it('goes back to a count the moment the mode is turned off', () => {
        const tl = [on(), observe(raviAgent, 'p95 rose'), ev('admission.autonomous_mode.disabled', { ...lee })];
        const out = projectAttention(tl, danaAgent);
        expect(out.votesAwaited).toEqual([]);
        expect(out.waitingForPeople?.count).toBe(1);
      });
    });

    it('reports nothing held once the gate is off, because nothing is staged', () => {
      const out = projectAttention([stage(ravi, 'x')], danaAgent, { admission: { gateEnabled: false } });
      expect('waitingForPeople' in out).toBe(false);
    });
  });

  describe('agentMayReadClaim', () => {
    const reader = { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-1' };
    const admitted = new Set([7]);

    it('reads anything admitted', () => {
      expect(agentMayReadClaim({ seq: 7, author: { humanActorId: 'u-ravi', kind: 'member' } }, reader, admitted)).toBe(true);
    });
    it("reads its own human's claim and its own", () => {
      expect(agentMayReadClaim({ seq: 1, author: { humanActorId: 'u-dana', kind: 'member' } }, reader, admitted)).toBe(true);
      expect(agentMayReadClaim({ seq: 2, author: { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-1', kind: 'agent' } }, reader, admitted)).toBe(true);
    });
    it("does not read a teammate's, a sibling agent's, or an unattributed staged claim", () => {
      expect(agentMayReadClaim({ seq: 3, author: { humanActorId: 'u-ravi', kind: 'member' } }, reader, admitted)).toBe(false);
      expect(agentMayReadClaim({ seq: 4, author: { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-2', kind: 'agent' } }, reader, admitted)).toBe(false);
      expect(agentMayReadClaim({ seq: 5 }, reader, admitted)).toBe(false);
      expect(agentMayReadClaim({ seq: 6, author: { humanActorId: '', kind: 'member' } }, { agentInstanceId: 'x' }, admitted)).toBe(false);
    });
    it('reads a staged observation while autonomous mode is on, and nothing more (feature 20260920-132909, US2)', () => {
      const ravis = { humanActorId: 'u-ravi', kind: 'member' };
      const on = { autonomousMode: true };
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'observation', state: 'staged' }, reader, admitted, on)).toBe(true);
      // Never above an observation, never withdrawn, never with the mode off,
      // and never on a ref that does not say what it is.
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'correlation', state: 'staged' }, reader, admitted, on)).toBe(false);
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'causal', state: 'staged' }, reader, admitted, on)).toBe(false);
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'observation', state: 'withdrawn' }, reader, admitted, on)).toBe(false);
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'observation', state: 'staged' }, reader, admitted)).toBe(false);
      expect(agentMayReadClaim({ seq: 3, author: ravis, class: 'observation', state: 'staged' }, reader, admitted, { autonomousMode: false })).toBe(false);
      expect(agentMayReadClaim({ seq: 3, author: ravis }, reader, admitted, on)).toBe(false);
    });
    it('words the count plainly', () => {
      expect(waitingForPeopleText(1)).toBe("1 finding from a teammate is waiting for a person's vote");
      expect(waitingForPeopleText(3)).toBe("3 findings from teammates are waiting for a person's vote");
    });
  });

  // ---- purity + stability (the ticket's Done-when) -------------------------

  describe('purity and stability', () => {
    function busyTimeline(): VettingEvent[] {
      reset();
      return [
        finding(alice),
        stage(bob, 'b1'),
        stage(carol, 'c1'),
        stage(alice, 'a1', { provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'q' }] }),
        position(carol, 1, 'corroborate'),
        flag(bob, 0, 'wrong region'),
      ];
    }

    it('returns a byte-identical result for repeated calls on the same timeline', () => {
      const tl = busyTimeline();
      const a = projectAttention(tl, alice, { now: T0 });
      const b = projectAttention(tl, alice, { now: T0 });
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    });

    it('does not mutate the events it is given', () => {
      const tl = busyTimeline();
      const before = JSON.stringify(tl);
      projectAttention(tl, alice, { now: T0 });
      expect(JSON.stringify(tl)).toBe(before);
    });

    it('is insensitive to the ORDER events arrive in', () => {
      const tl = busyTimeline();
      const ordered = projectAttention(tl, alice, { now: T0 });
      const shuffled = projectAttention([...tl].reverse(), alice, { now: T0 });
      expect(JSON.stringify(shuffled)).toBe(JSON.stringify(ordered));
    });

    it('never throws on an empty, malformed or legacy timeline', () => {
      for (const tl of [
        [] as VettingEvent[],
        [{ type: 'something.unknown', payload: {} }],
        [{ seq: 0, type: 'claim.corroborated', payload: { claimSeq: 999 } }],
        [{ seq: 0, type: 'context.flagged', payload: { targetSeq: 'not-a-number' } }],
      ] as VettingEvent[][]) {
        expect(() => projectAttention(tl, alice, { now: T0 })).not.toThrow();
        expect(projectAttention(tl, alice, { now: T0 }).counts.total).toBe(0);
      }
    });

    it('orders every list totally — soonest deadline first, seq breaking ties', () => {
      reset();
      const HOUR = 3_600_000;
      const tl = [
        stage(bob, 'later', {}, '2026-08-04T00:30:00.000Z'),
        stage(bob, 'sooner', {}, '2026-08-04T00:00:00.000Z'),
      ];
      const out = projectAttention(tl, alice, {
        admission: { policy: { ...KIND_POLICIES.incident, freshnessMs: HOUR } },
        now: '2026-08-04T00:45:00.000Z',
      });
      expect(out.votesAwaited.map((v) => v.statement)).toEqual(['sooner', 'later']);
    });
  });

  // ---- room lifecycle + shape ---------------------------------------------

  describe('room lifecycle', () => {
    it('reports nothing at all once the room is closed — vetting is frozen', () => {
      reset();
      const tl = [
        stage(bob, 'x'),
        { seq: 9, type: 'status.changed', occurredAt: T0, payload: { at: T0, status: 'resolved' } },
      ];
      const out = projectAttention(tl, alice);
      expect(out.incidentOpen).toBe(false);
      expect(out.counts).toEqual({ votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 });
    });

    it('echoes the participant by NAME and kind, never by raw id', () => {
      const out = projectAttention([], alice);
      expect(out.participant).toEqual({ displayName: 'Alice', kind: 'member' });
      expect(JSON.stringify(out)).not.toContain('u-alice');
    });

    it('totals the three lists into the one number a badge renders', () => {
      reset();
      const tl = [
        finding(alice),
        flag(bob, 0, 'nope'),
        stage(bob, 'x'),
        stage(carol, 'y'),
      ];
      const out = projectAttention(tl, alice, { now: T0 });
      expect(out.counts).toEqual({ votesAwaited: 2, flaggedOwnContext: 1, expiringClaims: 0, total: 3 });
    });
  });
});
