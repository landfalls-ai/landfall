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
