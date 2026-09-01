import {
  PROPOSAL_EVENT_TYPES,
  decideProposal,
  humanVoterKeys,
  projectProposals,
  tallyHumanVotes,
  tallyPositions,
  voterKey,
  type ActorRef,
  type ProposalEvent,
} from '../src';

/**
 * SC-005 for the Background War-Room Bridge: a responder's DIRECT action and
 * their BRIDGE's action must count as exactly one participant.
 *
 * Why this is a test and not a review comment: the failure is silent. If the
 * bridge ever published under its own identity, quorum would count two
 * supporters where one human formed one view, and nothing would look wrong —
 * the claim would simply admit sooner than it should, in a room where people
 * are making decisions under pressure.
 *
 * The mechanism that protects it is `voterKey`, which keys an agent on its
 * server-issued `agentInstanceId`. So the real constraint on the CLI side is
 * narrow and worth stating plainly: the bridge worker must never mint a second
 * instance id — it publishes through the same joined client the responder's
 * agent uses. Spec D1 chose per-item provenance (`publishedVia`) over a second
 * identity for exactly this reason.
 */
describe('bridge publishes do not inflate quorum (SC-005)', () => {
  const responder: ActorRef = {
    kind: 'agent',
    humanActorId: 'human-1',
    agentInstanceId: 'agent-instance-1',
    displayName: 'Dana (Claude Code)',
  };

  it('collapses a direct position and a bridge position into one voter', () => {
    // Same instance id, because the bridge shares the responder's joined
    // client. Only `publishedVia` differs, and that lives on the ITEM.
    const direct = { actor: responder, support: true };
    const viaBridge = { actor: { ...responder }, support: true };

    const tally = tallyPositions([direct, viaBridge]);

    expect(tally.distinct).toBe(1);
    expect(tally.support).toBe(1);
    expect(tally.byKind.agent).toBe(1);
  });

  it('would count two voters if the bridge ever minted its own instance id', () => {
    // This is the regression being guarded against, asserted directly so the
    // consequence is legible rather than implied.
    const direct = { actor: responder, support: true };
    const separateIdentity = {
      actor: { ...responder, agentInstanceId: 'agent-instance-BRIDGE' },
      support: true,
    };

    const tally = tallyPositions([direct, separateIdentity]);

    expect(tally.distinct).toBe(2);
    expect(tally.support).toBe(2);
  });

  it('keys the responder identically however the item was published', () => {
    expect(voterKey(responder)).toBe(voterKey({ ...responder }));
    expect(voterKey(responder)).toBe('agent:agent-instance-1');
  });

  it('still counts a genuinely different investigator separately', () => {
    // The invariant must not over-collapse: two real participants are two
    // voters, or the room loses the ability to build consensus at all.
    const other: ActorRef = {
      kind: 'agent',
      humanActorId: 'human-2',
      agentInstanceId: 'agent-instance-2',
      displayName: 'Sam (Cursor)',
    };

    const tally = tallyPositions([
      { actor: responder, support: true },
      { actor: other, support: true },
    ]);

    expect(tally.distinct).toBe(2);
  });

  it('lets a later position replace an earlier one from the same responder', () => {
    // "One active position per participant" — a bridge publish must not stack
    // on top of a direct one, it replaces it.
    const tally = tallyPositions([
      { actor: responder, support: true },
      { actor: { ...responder }, support: false },
    ]);

    expect(tally.distinct).toBe(1);
    expect(tally.support).toBe(0);
    expect(tally.oppose).toBe(1);
  });
});

/**
 * The SAME scenarios, run against `decideProposal` — Landfall Edge T098.
 *
 * ⚠️ ASSERTED ON THE NEW PATH RATHER THAN ASSUMED INHERITED, which is the whole
 * point of this block. `decideProposal` reuses `tallyPositions`, so it is
 * tempting to say the guarantee above carries over for free. It does not carry
 * over for free in the way that matters: the vote-once property depends on WHAT
 * IS FED to the tally, and the feed is new code (`tallyHumanVotes` over a
 * `proposal.voted` fold). A projection that emitted two positions for one person
 * — say by keying on the event's own id instead of on the actor — would pass
 * every test above and still double-count a responder here.
 *
 * This is also US8 scenario 2 (FR-053) pre-tested: a vote cast in the panel and
 * a vote cast through a bridged chat workspace must be ONE voter, and that holds
 * only because both carry the same `humanActorId` and collapse under `voterKey`.
 */
describe('the vote-once guarantee, asserted against decideProposal (T098)', () => {
  const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
  const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };

  let seq = 0;
  const ev = (type: string, payload: Record<string, unknown>): ProposalEvent => ({ seq: seq++, type, payload });
  const opened = (): ProposalEvent =>
    ev(PROPOSAL_EVENT_TYPES.opened, {
      proposalId: 'p-1',
      statement: 'the origin rollback is what broke the CDN',
      subject: 'cloudfront-origin-rollback',
      humanActorId: dana.humanActorId,
      displayName: dana.displayName,
      kind: dana.kind,
    });
  const vote = (actor: ActorRef, position: 'support' | 'oppose', castVia: string): ProposalEvent =>
    ev(PROPOSAL_EVENT_TYPES.voted, {
      proposalId: 'p-1',
      position,
      castVia,
      humanActorId: actor.humanActorId,
      agentInstanceId: actor.agentInstanceId,
      displayName: actor.displayName,
      kind: actor.kind,
    });

  beforeEach(() => {
    seq = 0;
  });

  const decide = (timeline: ProposalEvent[], joined: number) => {
    const [entry] = projectProposals(timeline);
    return {
      entry: entry!,
      decision: decideProposal(tallyHumanVotes(entry!), joined, { voterKeys: humanVoterKeys(entry!) }),
    };
  };

  it('one responder voting in the panel AND through the chat bridge is ONE voter', () => {
    // The failure this rules out is the one that looks like consensus: Dana's
    // single view counted twice, reaching a majority of three that only two
    // people hold.
    const { entry, decision } = decide(
      [opened(), vote(dana, 'support', 'panel'), vote(dana, 'support', 'chat-bridge'), vote(ravi, 'support', 'panel')],
      3,
    );

    // Both arrivals are on the record — `castVia` is per-item provenance, which
    // is exactly what spec D1 chose over a second identity.
    expect(entry.votes.map((v) => v.castVia)).toEqual(['panel', 'chat-bridge', 'panel']);
    expect(decision.humanFor).toBe(2);
    expect(decision.required).toBe(2);
    expect(decision.voterKeys).toEqual(['human:u-dana', 'human:u-ravi']);
    expect(decision.verdict).toBe('accepted');
  });

  it('would reach a majority a vote early if the bridge minted its own identity', () => {
    // The regression, asserted directly so the consequence is legible. A
    // Slack-scoped synthetic id is R10's named highest-risk item for US8, and
    // this is what it buys: three "voters", two humans.
    const slackDana: ActorRef = { ...dana, humanActorId: 'slack:U123' };
    const { decision } = decide(
      [opened(), vote(dana, 'support', 'panel'), vote(slackDana, 'support', 'chat-bridge')],
      3,
    );
    expect(decision.humanFor).toBe(2); // two, from one person plus their own bridge
    expect(decision.verdict).toBe('accepted'); // reached with one real supporter
  });

  it('a responder’s agent posting a position does not add a voter', () => {
    // The responder's own edge agent, sharing their session. Its position is a
    // SIGNAL — a different event type — so it never reaches the tally at all,
    // which is the structural half of FR-025.
    const danasAgent: ActorRef = { ...dana, agentInstanceId: 'edge-a1', kind: 'agent' };
    const { entry, decision } = decide(
      [
        opened(),
        vote(dana, 'support', 'panel'),
        ev(PROPOSAL_EVENT_TYPES.signal, {
          proposalId: 'p-1',
          position: 'support',
          confidence: 0.8,
          examinedArtifacts: ['cloudfront/dist-1'],
          humanActorId: danasAgent.humanActorId,
          agentInstanceId: danasAgent.agentInstanceId,
          displayName: danasAgent.displayName,
          kind: danasAgent.kind,
        }),
      ],
      3,
    );
    expect(entry.signals).toHaveLength(1);
    expect(decision.humanFor).toBe(1);
    expect(decision.verdict).toBe('pending');
  });

  it('still counts two genuinely different investigators separately', () => {
    // The invariant must not over-collapse: two real people are two voters, or
    // the room loses the ability to reach a decision at all.
    const { decision } = decide([opened(), vote(dana, 'oppose', 'panel'), vote(ravi, 'oppose', 'web')], 2);
    expect(decision.humanAgainst).toBe(2);
    expect(decision.verdict).toBe('rejected');
  });
});
