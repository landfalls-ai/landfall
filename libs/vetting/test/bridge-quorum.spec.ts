import { tallyPositions, voterKey, type ActorRef } from '../src';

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
