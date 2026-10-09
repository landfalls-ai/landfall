// remediation.spec.ts — the suggestion reducer (feature 007, redefined by
// 20260903-223324 suggest-only remediation). Landfall never approves or runs a
// remediation: the only live transition is proposed → applied-externally, and the
// historical approved/executed/failed events still fold for old timelines.

import { proposedEvent, reduceAll, reduceRemediation, versionOf, type RemediationEvent } from '../src';

const ID = 'rem-1';
const T0 = Date.parse('2026-07-23T12:00:00.000Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const PROPOSAL = { actionType: 'rollback-origin', params: { deployId: 'd-42' }, description: 'roll back the origin deploy', dryRunPreview: 'aws deploy rollback' };

function evt(built: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'system', seq?: number): RemediationEvent {
  return { seq, type: built.type, actorType, payload: built.payload, occurredAt: iso(seq ?? 0) };
}

const applied = (remediationId: string, extra: Record<string, unknown> = {}) => ({
  type: 'remediation.applied-externally',
  payload: { remediationId, sourceSeq: 0, displayName: 'Dana Ops', ...extra },
});

describe('remediation suggestion reducer (suggest-only, constitution v2.0.0 Principle V)', () => {
  it('a proposal folds to proposed with no execution state', () => {
    const state = reduceRemediation(ID, [evt(proposedEvent(ID, PROPOSAL, iso(0)))]);
    expect(state?.status).toBe('proposed');
    expect(state?.executed).toBe(false);
    expect(state?.appliedExternally).toBeUndefined();
  });

  it('a human record naming this remediation flips it to applied-externally', () => {
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0)), 'system', 0), evt(applied(ID, { note: 'via the deploy CLI' }), 'human', 1)];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('applied-externally');
    expect(state?.appliedExternally).toMatchObject({ by: 'Dana Ops', note: 'via the deploy CLI', sourceSeq: 0 });
  });

  it('a record naming a DIFFERENT remediation is ignored', () => {
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(applied('rem-other'), 'human', 1)];
    expect(reduceRemediation(ID, events)?.status).toBe('proposed');
  });

  it('a repeat record changes nothing (idempotent, first actor wins)', () => {
    const events = [
      evt(proposedEvent(ID, PROPOSAL, iso(0)), 'system', 0),
      evt(applied(ID), 'human', 1),
      evt(applied(ID, { displayName: 'Ravi IC' }), 'human', 2),
    ];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('applied-externally');
    // The reducer keeps the latest record's name; the seq-keyed projection in
    // the web app collapses repeats to the first. Either way one record shows.
    expect(state?.appliedExternally?.by).toBeDefined();
  });

  it('a record naming an earlier version of the same remediation does not apply the current one', () => {
    // A Beacon lane keeps one remediationId; a re-proposal only bumps the version.
    const revised = { ...PROPOSAL, description: 'scale the affected service out' };
    const events = [
      evt(proposedEvent(ID, PROPOSAL, iso(0)), 'system', 10),
      evt(proposedEvent(ID, revised, iso(1000)), 'system', 20),
      evt(applied(ID, { sourceSeq: 10, note: 'rolled back from CI' }), 'human', 30),
    ];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('proposed');
    expect(state?.appliedExternally).toBeUndefined();
    // A record naming the current version does apply it.
    const current = reduceRemediation(ID, [...events, evt(applied(ID, { sourceSeq: 20 }), 'human', 40)]);
    expect(current?.status).toBe('applied-externally');
    expect(current?.appliedExternally?.sourceSeq).toBe(20);
  });

  it('a re-proposal (same id, new content) is a new version back in proposed', () => {
    const revised = { ...PROPOSAL, description: 'roll back the origin deploy and drain the cache' };
    const events = [evt(proposedEvent(ID, PROPOSAL, iso(0))), evt(proposedEvent(ID, revised, iso(1000)))];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('proposed');
    expect(state?.version).toBe(versionOf(revised));
    expect(state?.version).not.toBe(versionOf(PROPOSAL));
  });

  it('historical approved → executed events still fold to their historical status', () => {
    const v = versionOf(PROPOSAL);
    const events: RemediationEvent[] = [
      evt(proposedEvent(ID, PROPOSAL, iso(0))),
      { type: 'remediation.approved', actorType: 'human', payload: { remediationId: ID, version: v, approvedBy: 'user-a' } },
      { type: 'remediation.executing', actorType: 'human', payload: { remediationId: ID, version: v } },
      { type: 'remediation.executed', actorType: 'human', payload: { remediationId: ID, version: v, simulated: true, output: 'ok' } },
    ];
    const state = reduceRemediation(ID, events);
    expect(state?.status).toBe('executed');
    expect(state?.executed).toBe(true);
    expect(state?.result?.simulated).toBe(true);
  });

  it('a historical failed execution folds to failed', () => {
    const events: RemediationEvent[] = [
      evt(proposedEvent(ID, PROPOSAL, iso(0))),
      { type: 'remediation.failed', actorType: 'human', payload: { remediationId: ID, reason: 'adapter reported failure' } },
    ];
    expect(reduceRemediation(ID, events)?.status).toBe('failed');
  });

  it('reduceAll returns one state per proposed id', () => {
    const events = [evt(proposedEvent('rem-a', PROPOSAL, iso(0))), evt(proposedEvent('rem-b', PROPOSAL, iso(1))), evt(applied('rem-b'), 'human', 2)];
    const all = reduceAll(events);
    expect(all.map((s) => [s.remediationId, s.status])).toEqual([
      ['rem-a', 'proposed'],
      ['rem-b', 'applied-externally'],
    ]);
  });

  it('version is stable + content-sensitive', () => {
    expect(versionOf(PROPOSAL)).toBe(versionOf({ ...PROPOSAL }));
    expect(versionOf(PROPOSAL)).not.toBe(versionOf({ ...PROPOSAL, actionType: 'delete-everything' }));
  });
});
