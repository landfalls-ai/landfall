// quorum.spec.ts — feature 034 T008. Two jobs:
//   (a) gate the extracted primitive itself (distinct-actor counting, author
//       exclusion, member/guest/agent splits, net after contests); and
//   (b) prove the EXTRACTION was behavior-preserving — `decideQuarantine` fed the
//       same inputs returns exactly what it returned before quorum.ts existed
//       (data-model.md invariant 17). The pre-extraction expectations below are
//       transcribed from feature 029's shipped `policy.spec.ts`, which itself
//       still runs TEXTUALLY UNMODIFIED.
import { decideQuarantine, DEFAULT_POLICY, hasHumanIn, hasMemberIn, humanSupport, meetsCorroborationQuorum, tallyPositions, type ActorRef, type ConfidenceTally, type Flag } from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const bot2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };

describe('quorum.tallyPositions', () => {
  it('counts DISTINCT actors — one actor voting ten times is one voter', () => {
    const t = tallyPositions([
      { actor: dana, support: true },
      { actor: dana, support: true },
      { actor: dana, support: true },
    ]);
    expect(t.distinct).toBe(1);
    expect(t.support).toBe(1);
    expect(t.net).toBe(1);
  });

  it('a later position from the same actor REPLACES the earlier one', () => {
    const t = tallyPositions([
      { actor: dana, support: true },
      { actor: dana, support: false },
    ]);
    expect(t.support).toBe(0);
    expect(t.oppose).toBe(1);
    expect(t.net).toBe(-1);
  });

  it('excludeActorKey drops an actor entirely (034 excludes the claim author)', () => {
    const t = tallyPositions(
      [
        { actor: dana, support: true },
        { actor: ravi, support: true },
      ],
      { excludeActorKey: 'human:u-dana' },
    );
    expect(t.support).toBe(1);
    expect(t.byKind.member).toBe(1);
  });

  it('splits SUPPORTING actors into member / guest / agent', () => {
    const t = tallyPositions([
      { actor: dana, support: true },
      { actor: sam, support: true },
      { actor: bot, support: true },
      { actor: ravi, support: false }, // opposing — not counted in byKind
    ]);
    expect(t.byKind).toEqual({ member: 1, guest: 1, agent: 1 });
    expect(humanSupport(t)).toBe(2); // member + guest
    expect(t.net).toBe(2);
  });

  it('splits OPPOSING actors the same way, without touching the support side (T104)', () => {
    // The gap this closed: `byKind` was populated only inside `if (p.support)`,
    // so a tally could say "three actors object" and could not say whether any
    // of them was a human. FR-030 is a MAJORITY, which is two-sided by
    // construction, so the number simply was not in the type.
    const t = tallyPositions([
      { actor: dana, support: false },
      { actor: sam, support: false },
      { actor: bot, support: false },
      { actor: ravi, support: true },
    ]);
    expect(t.byKindOppose).toEqual({ member: 1, guest: 1, agent: 1 });
    // Unchanged behaviour on the support side, which is what "additive only"
    // has to mean if `decideQuarantine` and `decideAdmission` are to be
    // untouched by this change.
    expect(t.byKind).toEqual({ member: 1, guest: 0, agent: 0 });
    expect(t.support).toBe(1);
    expect(t.oppose).toBe(3);
    expect(t.net).toBe(-2);
    expect(t.distinct).toBe(4);
  });

  it('applies the same unresolved-kind fallback on the opposing side (T104)', () => {
    const unknown: ActorRef = { humanActorId: 'u-y', agentInstanceId: '', displayName: 'Participant' };
    const t = tallyPositions([{ actor: unknown, support: false }]);
    expect(t.byKindOppose.member).toBe(1);
    expect(t.byKindOppose.agent).toBe(0);
  });

  it('an actor with an UNRESOLVED kind counts as a human (029 fallback preserved)', () => {
    const unknown: ActorRef = { humanActorId: 'u-x', agentInstanceId: '', displayName: 'Participant' };
    const t = tallyPositions([{ actor: unknown, support: true }]);
    expect(t.byKind.member).toBe(1);
    expect(humanSupport(t)).toBe(1);
  });

  it('net subtracts opposing positions', () => {
    const t = tallyPositions([
      { actor: dana, support: true },
      { actor: ravi, support: true },
      { actor: sam, support: false },
    ]);
    expect(t.support).toBe(2);
    expect(t.oppose).toBe(1);
    expect(t.net).toBe(1);
    expect(t.distinct).toBe(3);
  });

  it('is total — empty/garbage input never throws', () => {
    // `byKindOppose` was added ADDITIVELY by Landfall Edge T104 — before it, a
    // human NO vote was not recoverable from a tally at all (the `else` branch
    // incremented `oppose` and nothing else). The five fields this assertion
    // already covered are unchanged; the sixth is the entire change.
    expect(tallyPositions([])).toEqual({
      distinct: 0,
      support: 0,
      oppose: 0,
      net: 0,
      byKind: { member: 0, guest: 0, agent: 0 },
      byKindOppose: { member: 0, guest: 0, agent: 0 },
    });
    expect(() => tallyPositions([{ actor: undefined as unknown as ActorRef, support: true }])).not.toThrow();
  });
});

describe('quorum.hasHumanIn / hasMemberIn', () => {
  it('a guest IS a human but is NOT a member', () => {
    expect(hasHumanIn([sam])).toBe(true);
    expect(hasMemberIn([sam])).toBe(false);
    expect(hasMemberIn([dana])).toBe(true);
  });
  it('agents are neither', () => {
    expect(hasHumanIn([bot, bot2])).toBe(false);
    expect(hasMemberIn([bot, bot2])).toBe(false);
  });
  it('tolerates undefined entries', () => {
    expect(hasHumanIn([undefined, dana])).toBe(true);
    expect(hasHumanIn([undefined])).toBe(false);
  });
});

describe('quorum.meetsCorroborationQuorum — THE agent-alone guard, one implementation', () => {
  it('requires both the count AND a human', () => {
    expect(meetsCorroborationQuorum(2, 1, 2)).toBe(true);
    expect(meetsCorroborationQuorum(2, 0, 2)).toBe(false); // agents only
    expect(meetsCorroborationQuorum(1, 1, 2)).toBe(false); // below count
  });
  it('the human requirement is a fixed conjunct — there is no parameter to disable it', () => {
    // Only three arguments exist; none of them can turn the human check off.
    expect(meetsCorroborationQuorum(99, 0, 0)).toBe(false);
  });
});

describe('extraction regression: decideQuarantine is behavior-identical (invariant 17)', () => {
  const tally = (concur: number, dissent: number, human: number, agent: number): ConfidenceTally => ({
    targetSeq: 1,
    concur,
    dissent,
    net: concur - dissent,
    distinctVoters: concur + dissent,
    concurByKind: { human, agent },
  });
  const noFlags: Flag[] = [];

  it('two distinct human concurs (net≥2) → quarantine via tally', () => {
    expect(decideQuarantine(tally(2, 0, 2, 0), noFlags)).toEqual({ quarantine: true, trigger: 'tally' });
  });

  it('one human + one agent concur (net≥2, ≥1 human) → quarantine', () => {
    expect(decideQuarantine(tally(2, 0, 1, 1), noFlags)).toEqual({ quarantine: true, trigger: 'tally' });
  });

  it('agents alone can never satisfy the corroboration minimum — at ANY count', () => {
    for (const n of [2, 3, 5, 50]) {
      expect(decideQuarantine(tally(n, 0, 0, n), noFlags)).toEqual({ quarantine: false });
    }
  });

  it('one human concur alone (below minVoters) → no quarantine', () => {
    expect(decideQuarantine(tally(1, 0, 1, 0), noFlags)).toEqual({ quarantine: false });
  });

  it('dissent drags net below threshold → contested, no quarantine', () => {
    expect(decideQuarantine(tally(2, 1, 2, 0), noFlags)).toEqual({ quarantine: false });
  });

  it('a self-retraction still short-circuits with no corroboration', () => {
    const flags: Flag[] = [{ targetSeq: 1, targetKind: 'chat.message', reason: 'my mistake', actor: dana, selfRetraction: true, at: 't' }];
    expect(decideQuarantine(tally(0, 0, 0, 0), flags)).toEqual({ quarantine: true, trigger: 'self-retraction' });
  });

  it('still honors a custom policy', () => {
    expect(decideQuarantine(tally(1, 0, 1, 0), noFlags, { threshold: 1, minVoters: 1 })).toEqual({ quarantine: true, trigger: 'tally' });
    expect(DEFAULT_POLICY).toEqual({ threshold: 2, minVoters: 2 });
  });

  it('still tolerates a malformed policy (non-finite numbers fall back to defaults)', () => {
    expect(decideQuarantine(tally(2, 0, 2, 0), noFlags, { threshold: NaN, minVoters: NaN })).toEqual({ quarantine: true, trigger: 'tally' });
  });
});
