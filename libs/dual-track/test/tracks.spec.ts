// tracks.spec.ts — dual-track projection gate (feature 027). Latest-supersedes per
// lane, honest `none` sentinels, distinct ids, independent supersession, and the
// incident-close freeze (contracts/dual-track.md §1 invariants 1,2,7,8).
import { versionOf, type RemediationEvent } from '@landfall/remediation';
import {
  buildFastStabilization,
  buildProductionMitigation,
  projectTracks,
  trackProposedEvent,
  type TrackProposalInput,
} from '../src';

let clock = 0;
const at = (): string => new Date(Date.parse('2026-07-25T12:00:00.000Z') + clock++ * 1000).toISOString();

function proposalEvent(input: TrackProposalInput, seq: number): RemediationEvent {
  const built = trackProposedEvent(input.remediationId, input, at());
  return { seq, type: built.type, actorType: 'system', payload: built.payload };
}

const fastInput = (id = 'rem_fast', description = 'Roll origin back to prev'): TrackProposalInput =>
  buildFastStabilization({
    remediationId: id,
    actionType: 'rollback-origin',
    description,
    blastRadius: 'all origin traffic ~30s',
    undo: 're-deploy current',
    mitigationExists: true,
    followUpMitigationId: 'rem_mit',
    provenance: [{ sourceType: 'finding', sourceSeq: 1, quote: '5xx after deploy' }],
  });

const mitInput = (id = 'rem_mit'): TrackProposalInput =>
  buildProductionMitigation({
    remediationId: id,
    rootCause: 'bad origin config in d-991',
    rootCauseConfidence: 0.8,
    stableFix: 'add config gate',
    provenance: [{ sourceType: 'hypothesis', sourceSeq: 2, quote: 'config regression' }],
  });

describe('projectTracks (feature 027)', () => {
  it('INV-1: empty timeline → both lanes present as kind:none; history=[]', () => {
    const t = projectTracks([], true);
    expect(t.fast.kind).toBe('none');
    expect(t.mitigation.kind).toBe('none');
    expect(t.mitigation.rootCauseUndetermined).toBe(true);
    expect(t.history).toEqual([]);
  });

  it('INV-8: fast & mitigation get distinct remediationIds', () => {
    const t = projectTracks([proposalEvent(fastInput(), 0), proposalEvent(mitInput(), 1)], true);
    expect(t.fast.kind).toBe('action');
    expect(t.mitigation.kind).toBe('action');
    expect(t.fast.remediationId).toBe('rem_fast');
    expect(t.mitigation.remediationId).toBe('rem_mit');
    expect(t.fast.remediationId).not.toBe(t.mitigation.remediationId);
  });

  it('INV-2: two fast proposals → later wins; earlier → history superseded (FR-010)', () => {
    const events = [
      proposalEvent(fastInput('rem_fast', 'Roll origin back to prev'), 0),
      proposalEvent(mitInput(), 1),
      proposalEvent(fastInput('rem_fast', 'Scale origin to 6 tasks'), 2),
    ];
    const t = projectTracks(events, true);
    expect(t.fast.description).toBe('Scale origin to 6 tasks');
    const superseded = t.history.filter((h) => h.track === 'fast-stabilization');
    expect(superseded).toHaveLength(1);
    expect(superseded[0].description).toBe('Roll origin back to prev');
    expect(superseded[0].status).toBe('superseded');
  });

  it('INV-8b: superseding the fast lane does NOT touch the mitigation lane (FR-007)', () => {
    const events = [
      proposalEvent(fastInput('rem_fast', 'v1'), 0),
      proposalEvent(mitInput('rem_mit'), 1),
      proposalEvent(fastInput('rem_fast', 'v2'), 2),
    ];
    const t = projectTracks(events, true);
    expect(t.mitigation.remediationId).toBe('rem_mit');
    expect(t.mitigation.kind).toBe('action');
    expect(t.history.filter((h) => h.track === 'production-mitigation')).toHaveLength(0);
  });

  it('current-lane lifecycle status reflects a HISTORICAL human approval (old timelines, reused 007 reducer)', () => {
    const fast = fastInput();
    const v = versionOf({ actionType: fast.actionType, params: fast.params, description: fast.description });
    const events: RemediationEvent[] = [
      proposalEvent(fast, 0),
      { seq: 1, type: 'remediation.approved', actorType: 'human', payload: { remediationId: 'rem_fast', version: v, approvedBy: 'user-a', at: at() } },
    ];
    const t = projectTracks(events, true);
    expect(t.fast.status).toBe('approved');
  });

  it('applied-externally on the fast lane leaves the mitigation proposed (suggest-only remediation)', () => {
    const events: RemediationEvent[] = [
      proposalEvent(fastInput(), 0),
      proposalEvent(mitInput(), 1),
      { seq: 2, type: 'remediation.applied-externally', actorType: 'human', payload: { remediationId: 'rem_fast', sourceSeq: 0, displayName: 'Dana Ops' } },
    ];
    const t = projectTracks(events, true);
    expect(t.fast.status).toBe('applied-externally');
    expect(t.mitigation.status).toBe('proposed');
  });

  it('a record naming a replaced version of the fast lane does not mark the current version applied', () => {
    const events: RemediationEvent[] = [
      proposalEvent(fastInput(), 0),
      proposalEvent(fastInput('rem_fast', 'Scale the affected service out'), 5),
      { seq: 6, type: 'remediation.applied-externally', actorType: 'human', payload: { remediationId: 'rem_fast', sourceSeq: 0, displayName: 'Dana Ops' } },
    ];
    const t = projectTracks(events, true);
    expect(t.fast.seq).toBe(5);
    expect(t.fast.status).toBe('proposed');
  });

  it('INV-7: incidentOpen===false → last proposals unchanged + frozen flag (FR-011)', () => {
    const events = [proposalEvent(fastInput(), 0), proposalEvent(mitInput(), 1)];
    const open = projectTracks(events, true);
    const closed = projectTracks(events, false);
    expect(closed.incidentOpen).toBe(false);
    expect(closed.fast.description).toBe(open.fast.description);
    expect(closed.mitigation.description).toBe(open.mitigation.description);
  });

  it('total: ignores legacy/untracked + unknown events without throwing', () => {
    const events: RemediationEvent[] = [
      { seq: 0, type: 'remediation.proposed', actorType: 'human', payload: { remediationId: 'legacy', version: 'v1', actionType: 'x', description: 'no track' } },
      { seq: 1, type: 'some.unrelated.event', payload: {} },
      proposalEvent(fastInput(), 2),
    ];
    const t = projectTracks(events, true);
    expect(t.fast.remediationId).toBe('rem_fast');
    expect(t.history).toEqual([]); // the legacy untracked proposal is not a track proposal
  });
});
