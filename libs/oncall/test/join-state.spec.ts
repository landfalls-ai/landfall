// join-state.spec.ts (T025, US3) — roster ⨝ presence → join state gate
// (FR-011/FR-012, US3 AC4).
import { joinStates } from '../src';
import type { OnCallResponder, PresenceEntry } from '../src';

const dana: OnCallResponder = {
  responderId: 'PUSER1', displayName: 'Dana Ops', email: 'dana@acme.example', slackHandle: 'U0SLACK1',
  slackReachable: 'reachable', role: 'primary', escalationPolicyRef: 'PABC123', provenance: { lookupSeq: 1, query: 'q' },
};
const ravi: OnCallResponder = {
  responderId: 'PUSER2', displayName: 'Ravi On', email: 'ravi@acme.example',
  slackReachable: 'unmatched', role: 'secondary', escalationPolicyRef: 'PABC123', provenance: { lookupSeq: 1, query: 'q' },
};

function presence(humanActorId: string, displayName: string, status: PresenceEntry['status']): PresenceEntry {
  return { humanActorId, agentInstanceId: 'a1', displayName, joinedAt: 1, lastActiveAt: 2, status };
}

describe('joinStates (FR-011 / FR-012 / US3 AC4)', () => {
  it('roster member absent from presence → not-joined', () => {
    const js = joinStates([dana], []);
    expect(js).toHaveLength(1);
    expect(js[0].join).toBe('not-joined');
    expect(js[0].initials).toBe('DO'); // display name → initials, never a raw id
    expect(js[0].displayName).toBe('Dana Ops');
  });

  it('present (matched by email/displayName) → joined-present', () => {
    const js = joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'present')]);
    expect(js[0].join).toBe('joined-present');
  });

  it('left → joined-left (distinct from never-joined)', () => {
    const js = joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'left')]);
    expect(js[0].join).toBe('joined-left');
  });

  it('a present participant NOT on the roster produces no on-call join-state (US3 AC4)', () => {
    const js = joinStates([dana], [presence('someone-else@acme.example', 'Random Bystander', 'present')]);
    expect(js).toHaveLength(1);
    expect(js[0].responderId).toBe('PUSER1');
    expect(js[0].join).toBe('not-joined'); // dana still not joined; the bystander is not added
  });

  it('matches by slack handle too', () => {
    const js = joinStates([dana], [presence('U0SLACK1', 'Dana', 'present')]);
    expect(js[0].join).toBe('joined-present');
  });

  it('an unmatched-on-slack responder still tracked for join state (matched by email)', () => {
    const js = joinStates([ravi], [presence('ravi@acme.example', 'Ravi On', 'present')]);
    expect(js[0].join).toBe('joined-present');
    expect(js[0].role).toBe('secondary');
  });
});

// ─── T005 / #442: acknowledgement folded in (feature 055, FR-007/FR-008) ────────
//
// The whole rule is a precedence: presence beats a click, always. What is worth
// proving is each side of that — that an ack DOES show when there is no presence
// (otherwise the state is unreachable and the feature is invisible), and that it
// does NOT show when there is any (otherwise a stale click would misreport someone
// who has already left the room as merely "acknowledged", which reads as "still on
// their way").
describe('joinStates — acknowledgement (feature 055 FR-007/FR-008)', () => {
  const acked = (...ids: string[]) => new Set(ids);

  it('acknowledged with no presence at all → acknowledged (FR-007)', () => {
    const js = joinStates([dana], [], acked('PUSER1'));
    expect(js[0].join).toBe('acknowledged');
  });

  it('acknowledged AND present → joined-present, because presence wins (FR-008)', () => {
    const js = joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'present')], acked('PUSER1'));
    expect(js[0].join).toBe('joined-present');
  });

  it('acknowledged AND since left → joined-left, not downgraded to acknowledged (FR-008)', () => {
    // The case a naive "ack overrides not-joined" implementation gets wrong in the
    // other direction: someone who came and left is further along than someone who
    // only clicked, and reporting them as `acknowledged` would say they are still
    // on their way.
    const js = joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'left')], acked('PUSER1'));
    expect(js[0].join).toBe('joined-left');
  });

  it('not acknowledged and not present → not-joined, exactly as before', () => {
    const js = joinStates([dana], [], acked('PUSER2'));
    expect(js[0].join).toBe('not-joined');
  });

  it('acknowledges only the responder in the set, not the whole roster', () => {
    const js = joinStates([dana, ravi], [], acked('PUSER2'));
    expect(js.map((j) => j.join)).toEqual(['not-joined', 'acknowledged']);
  });

  it('ignores an acknowledgement for someone who is not on the roster', () => {
    // Mirrors how unmatched presence is already treated: this function reports on
    // the roster it was handed and never invents a responder.
    const js = joinStates([dana], [], acked('PGHOST9'));
    expect(js).toHaveLength(1);
    expect(js[0].join).toBe('not-joined');
  });

  it('omitting the set is exactly the pre-055 answer', () => {
    // What keeps every existing caller byte-identical until T015 wires the real
    // set in — an omitted set means "no acknowledgements known", never a different
    // classification.
    expect(joinStates([dana], [])).toEqual(joinStates([dana], [], new Set()));
    expect(joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'present')])).toEqual(
      joinStates([dana], [presence('dana@acme.example', 'Dana Ops', 'present')], new Set()),
    );
  });

  it('is pure — the same inputs give the same answer, and the set is not mutated', () => {
    const set = acked('PUSER1');
    const first = joinStates([dana], [], set);
    const second = joinStates([dana], [], set);
    expect(second).toEqual(first);
    expect([...set]).toEqual(['PUSER1']);
  });
});
