// fixtures.ts — one deterministic governance projection the governance
// component tests share (feature 20260903-101046). Not a test file itself
// (`testMatch` is `*.test.ts(x)`), not exported from the lib index.
//
// The room: Dana (member) and Vic (guest) are joined humans; Beacon is the
// room's own investigator and Vic runs Codex. One waiting finding, one waiting
// proposal (proposed by Beacon), two in-context items, one removed-then-restored
// finding (back in context), one removed finding, one finding marked invalid
// after it entered (back to waiting), one rejected proposal and one withdrawn
// finding.
//
// Actor shapes follow the server's `displayOf` (libs/vetting/src/governance.ts,
// spec 20260929-201526 review finding 3): an agent always carries `agentLabel`
// and never `viaAgent`; Beacon is stamped "Diagnosis Agent" with no human.
import type { ActorDisplay, ContextItem, GovernanceProjection, RosterEntry, Transition } from '../api/governance';

export const NOW = '2026-09-03T11:00:00.000Z';

export const dana: ActorDisplay = { displayName: 'Dana Ops', kind: 'member', humanActorId: 'h-dana' };
export const vic: ActorDisplay = { displayName: 'Vic Guest', kind: 'guest', humanActorId: 'h-vic' };
export const beacon: ActorDisplay = { displayName: 'Diagnosis Agent', kind: 'agent', agentLabel: 'Diagnosis Agent', humanActorId: '' };
/** Vic's edge agent: the owner's name stamped as `displayName`, the edge label as `agentLabel`. */
export const vicCodex: ActorDisplay = { displayName: 'Vic Guest', kind: 'agent', agentLabel: 'Codex', humanActorId: 'h-vic' };

const findingBar = { kind: 'corroboration' as const, corroborators: 2, requireMember: true, requireHuman: true, contradictions: 0 };
const proposalBar = { kind: 'majority' as const, joinedHumans: 3, required: 2 };

export function finding(seq: number, over: Partial<ContextItem> = {}): ContextItem {
  return {
    kind: 'finding',
    ref: { kind: 'finding', seq },
    anchorSeq: seq,
    state: 'waiting',
    statement: `finding ${seq}: origin latency rose at 10:0${seq % 10}`,
    proposer: dana,
    proposedAt: '2026-09-03T10:05:00.000Z',
    statedConfidence: 0.7,
    derivedLevel: 'asserted',
    claimClass: 'observation',
    bar: findingBar,
    tally: { for: 1, against: 0, required: 2, humanFor: 1, humanAgainst: 0 },
    positions: [{ by: vic, position: 'support', reason: 'saw it in the CDN logs', at: '2026-09-03T10:06:00.000Z', castVia: 'web' }],
    signals: [],
    verifications: [],
    removals: [],
    pulls: [],
    closenessToDecision: 0.5,
    contributorKeys: ['h-vic'],
    ...over,
  };
}

export function proposal(id: string, over: Partial<ContextItem> = {}): ContextItem {
  return {
    kind: 'proposal',
    ref: { kind: 'proposal', proposalId: id, openedAtSeq: 15 },
    anchorSeq: 15,
    state: 'waiting',
    statement: `cdn-edge-1 is implicated (${id})`,
    subject: 'cdn-edge-1',
    proposer: beacon,
    proposedAt: '2026-09-03T10:15:00.000Z',
    statedConfidence: 0.85,
    bar: proposalBar,
    tally: { for: 1, against: 0, required: 2, humanFor: 1, humanAgainst: 0 },
    positions: [{ by: dana, position: 'support', at: '2026-09-03T10:16:00.000Z', castVia: 'panel' }],
    signals: [{ by: beacon, position: 'support', confidence: 0.85, examinedArtifacts: ['a1', 'a2', 'a3'], reason: 'three 5xx bursts align', at: '2026-09-03T10:15:00.000Z' }],
    verifications: [],
    removals: [],
    pulls: [],
    closenessToDecision: 0.5,
    contributorKeys: ['h-dana'],
    ...over,
  };
}

export const waitingFinding = finding(7);
export const waitingProposal = proposal('p-1');

export const inContextFinding = finding(25, {
  state: 'in-context',
  statement: 'dns resolution failed for origin-b',
  derivedLevel: 'corroborated',
  tally: { for: 2, against: 0, required: 2, humanFor: 2, humanAgainst: 0 },
  positions: [
    { by: vic, position: 'support', reason: 'reproduced with dig', at: '2026-09-03T10:26:00.000Z', castVia: 'web' },
    { by: dana, position: 'support', at: '2026-09-03T10:27:00.000Z', castVia: 'web' },
  ],
  verifications: [{ outcome: 'succeeded', descriptorRef: 'desc:dns-b', detail: 'NXDOMAIN observed', by: 'verification-service', at: '2026-09-03T10:28:00.000Z' }],
  entry: {
    at: '2026-09-03T10:30:00.000Z',
    atSeq: 30,
    reason: 'bar-met',
    requiredBar: findingBar,
    contributions: [],
    verifiedBy: [{ outcome: 'succeeded', descriptorRef: 'desc:dns-b', detail: 'NXDOMAIN observed', by: 'verification-service', at: '2026-09-03T10:28:00.000Z' }],
  },
  pulls: [
    { member: dana, agentInstanceId: 'ai-1', channel: 'agent-session', at: '2026-09-03T10:31:00.000Z', throughSeq: 30 },
    { member: vic, agentInstanceId: 'ai-2', channel: 'edge-companion', at: '2026-09-03T10:32:00.000Z', throughSeq: 30 },
  ],
  closenessToDecision: 1,
});

export const inContextProposal = proposal('p-0', {
  ref: { kind: 'proposal', proposalId: 'p-0', openedAtSeq: 10, decidedAtSeq: 20 },
  anchorSeq: 20,
  state: 'in-context',
  statement: 'cdn-edge-2 is implicated (p-0)',
  entry: {
    at: '2026-09-03T10:20:00.000Z',
    atSeq: 20,
    reason: 'majority',
    requiredBar: proposalBar,
    snapshot: { joinedHumanCount: 3, required: 2, humanFor: 2, humanAgainst: 0 },
    contributions: [],
    verifiedBy: [],
  },
  closenessToDecision: 1,
});

/** Entered, removed by a vote, then restored: back in context. */
export const restoredFinding = finding(3, {
  state: 'in-context',
  statement: 'the rollback at 09:50 caused the spike',
  entry: { at: '2026-09-03T10:02:00.000Z', atSeq: 4, reason: 'gate-off', requiredBar: findingBar, contributions: [], verifiedBy: [] },
  removals: [
    {
      flaggedBy: vic,
      flagReason: 'the rollback finished before the spike',
      flaggedAt: '2026-09-03T10:38:00.000Z',
      votes: [
        { by: dana, stance: 'concur', reason: 'timestamps disagree', at: '2026-09-03T10:39:00.000Z' },
        { by: vic, stance: 'concur', reason: 'same', at: '2026-09-03T10:39:30.000Z' },
      ],
      quarantinedAt: '2026-09-03T10:40:00.000Z',
      quarantinedAtSeq: 40,
      trigger: 'corroborated',
      rejectionReason: 'wrong context',
      restored: { by: dana, reason: 'partially right after all', at: '2026-09-03T10:50:00.000Z', atSeq: 45 },
    },
  ],
  pulls: [{ member: dana, agentInstanceId: 'ai-1', channel: 'agent-session', at: '2026-09-03T10:10:00.000Z', throughSeq: 4 }],
});

/** Proposed by Vic's Codex, accepted, then voted out and still out. */
export const removedFinding = finding(5, {
  state: 'removed',
  statement: 'edge-3 was drained at 10:01',
  proposer: vicCodex,
  proposedAt: '2026-09-03T10:06:00.000Z',
  positions: [
    { by: vicCodex, position: 'support', at: '2026-09-03T10:06:00.000Z', byPosting: true },
    { by: dana, position: 'support', at: '2026-09-03T10:08:00.000Z', castVia: 'web' },
  ],
  entry: { at: '2026-09-03T10:08:00.000Z', atSeq: 8, reason: 'bar-met', requiredBar: findingBar, contributions: [], verifiedBy: [] },
  removals: [
    {
      flaggedBy: dana,
      flagReason: 'edge-3 was never drained',
      flaggedAt: '2026-09-03T10:41:00.000Z',
      votes: [{ by: dana, stance: 'concur', reason: 'drain log is empty', at: '2026-09-03T10:41:30.000Z' }],
      quarantinedAt: '2026-09-03T10:42:00.000Z',
      quarantinedAtSeq: 42,
      trigger: 'corroborated',
      rejectionReason: 'edge-3 was never drained',
    },
  ],
});

/** Accepted, then marked invalid by a person: back to waiting. The only
 * record is a `removed` transition matching no removal (review finding 4). */
export const demotedFinding = finding(12, {
  state: 'waiting',
  statement: 'the TLS cert rotated at 10:11',
  proposedAt: '2026-09-03T10:11:00.000Z',
  positions: [{ by: vic, position: 'support', at: '2026-09-03T10:12:00.000Z', castVia: 'web' }],
  entry: { at: '2026-09-03T10:13:00.000Z', atSeq: 13, reason: 'bar-met', requiredBar: findingBar, contributions: [], verifiedBy: [] },
});

export const rejectedProposal = proposal('p-9', {
  ref: { kind: 'proposal', proposalId: 'p-9', openedAtSeq: 33, decidedAtSeq: 36 },
  anchorSeq: 36,
  state: 'rejected',
  statement: 'cdn-edge-9 is implicated (p-9)',
  tally: { for: 0, against: 2, required: 2, humanFor: 0, humanAgainst: 2 },
  positions: [
    { by: dana, position: 'oppose', reason: 'edge-9 was not serving', at: '2026-09-03T10:34:00.000Z' },
    { by: vic, position: 'oppose', at: '2026-09-03T10:35:00.000Z' },
  ],
});

export const withdrawnFinding = finding(11, {
  state: 'withdrawn',
  statement: '',
  proposedAt: '2026-09-03T10:33:00.000Z',
  positions: [],
  tally: { for: 0, against: 0, required: 2, humanFor: 0, humanAgainst: 0 },
});

export const roster: RosterEntry[] = [
  {
    member: dana,
    leaseLive: true,
    agents: [
      { agentInstanceId: 'ai-1', label: 'Claude Code', channel: 'agent-session', lastPullAt: '2026-09-03T10:31:00.000Z', lastPullThroughSeq: 30 },
      { agentInstanceId: 'ai-1b', label: 'Companion', channel: 'edge-companion', lastPullAt: '2026-09-03T10:51:00.000Z', lastPullThroughSeq: 45 },
    ],
    current: true,
    noAgentBound: false,
  },
  {
    member: vic,
    leaseLive: true,
    agents: [{ agentInstanceId: 'ai-2', label: 'Codex', channel: 'edge-companion', lastPullAt: '2026-09-03T10:32:00.000Z', lastPullThroughSeq: 30 }],
    current: false,
    behindSince: '2026-09-03T10:50:00.000Z',
    noAgentBound: false,
  },
  {
    member: { displayName: 'Sam Idle', kind: 'member', humanActorId: 'h-sam' },
    leaseLive: false,
    agents: [],
    current: false,
    noAgentBound: true,
  },
];

export const transitions: Transition[] = [
  { seq: 1, at: '2026-09-03T10:00:00.000Z', kind: 'declared', label: 'Incident declared' },
  { seq: 4, at: '2026-09-03T10:02:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 3 }, label: 'Entered: rollback' },
  { seq: 8, at: '2026-09-03T10:08:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 5 }, label: 'Entered: edge-3' },
  { seq: 13, at: '2026-09-03T10:13:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 12 }, label: 'Entered: tls' },
  { seq: 14, at: '2026-09-03T10:14:00.000Z', kind: 'removed', item: { kind: 'finding', seq: 12 }, label: 'Returned to staging: the TLS cert rotated at 10:11' },
  { seq: 20, at: '2026-09-03T10:20:00.000Z', kind: 'entered', item: { kind: 'proposal', proposalId: 'p-0', openedAtSeq: 10, decidedAtSeq: 20 }, label: 'Entered: cdn-edge-2' },
  { seq: 30, at: '2026-09-03T10:30:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 25 }, label: 'Entered: dns' },
  { seq: 36, at: '2026-09-03T10:36:00.000Z', kind: 'rejected', item: { kind: 'proposal', proposalId: 'p-9', openedAtSeq: 33, decidedAtSeq: 36 }, label: 'Rejected: cdn-edge-9' },
  { seq: 40, at: '2026-09-03T10:40:00.000Z', kind: 'removed', item: { kind: 'finding', seq: 3 }, label: 'Removed: rollback' },
  { seq: 42, at: '2026-09-03T10:42:00.000Z', kind: 'removed', item: { kind: 'finding', seq: 5 }, label: 'Removed: edge-3' },
  // The withdrawn finding's own point (FR-012): the server labels it bare
  // and strips the statement, so the timeline renders the label alone.
  { seq: 44, at: '2026-09-03T10:45:00.000Z', kind: 'withdrawn', item: { kind: 'finding', seq: 11 }, label: 'Withdrawn' },
  { seq: 45, at: '2026-09-03T10:50:00.000Z', kind: 'restored', item: { kind: 'finding', seq: 3 }, label: 'Restored: rollback' },
];

export const view: GovernanceProjection = {
  status: {
    inContext: 3,
    waiting: 3,
    removed: 1,
    lastChangeAt: '2026-09-03T10:50:00.000Z',
    lastChangeSeq: 45,
    gateMode: 'on',
    gateEnabledAt: '2026-09-03T09:00:00.000Z',
    declaredAt: '2026-09-03T10:00:00.000Z',
    stage: 'converging',
  },
  items: [demotedFinding, waitingFinding, waitingProposal, inContextFinding, inContextProposal, restoredFinding, removedFinding, rejectedProposal, withdrawnFinding],
  roster,
  transitions,
  headSeq: 50,
};
