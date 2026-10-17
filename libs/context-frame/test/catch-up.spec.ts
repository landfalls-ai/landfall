// catch-up.spec.ts — contracts/catch-up-view.md rules 1-6. Pure: no infrastructure.
import { admittedEvent, quarantinedEvent, stagedEvent, type ActorRef } from '@landfall/vetting';
import { assembleFrame, type AssembleFrameOptions } from '../src/brief';
import { buildCatchUp, CATCH_UP_MAX_TEXT, type BuildCatchUpOptions } from '../src/catch-up';
import type { FrameBrief, FrameBriefItem, FrameEvent, FrameIncidentSummary } from '../src/types';

const item = (seq: number, statement: string, basis = 'established', by = 'Dana Ops'): FrameBriefItem => ({ seq, statement, by, basis });

function brief(over: Partial<FrameBrief> = {}): FrameBrief {
  return { established: [], workingTheory: [], disproved: [], open: [], awaitingDecision: [], ...over };
}

const opts = (over: Partial<BuildCatchUpOptions> = {}): BuildCatchUpOptions => ({
  audience: 'room',
  title: 'Checkout errors',
  asOf: '2026-10-17T10:00:00.000Z',
  asOfSeq: 40,
  ...over,
});

describe('buildCatchUp: sections and audience', () => {
  const b = brief({
    established: [item(5, 'The origin returned 502s after the deploy')],
    workingTheory: [item(9, 'Maybe the cache is cold', 'working-theory')],
    disproved: [item(7, 'Not the database', 'ruled-out-claim')],
    open: [
      item(11, 'Roll back the deploy', 'remediation-suggested'),
      item(-1, 'Restart the origin pool', 'remediation-applied-externally'),
    ],
    awaitingDecision: [
      { kind: 'finding', seq: 13, statement: 'Scale the pool', by: 'Ravi IC', bar: 'needs 2', tally: '1 for', notEstablished: true },
    ],
  });

  it('puts only established items under Known and never a working theory', () => {
    const v = buildCatchUp(b, opts());
    expect(v.known.items.map((i) => i.text)).toEqual(['The origin returned 502s after the deploy']);
    expect(v.known.items.every((i) => i.kind === 'established')).toBe(true);
    expect(JSON.stringify(v.known)).not.toContain('cache is cold');
  });

  it('maps Tried to ruled-out and applied remediations, and Pending to the rest', () => {
    const v = buildCatchUp(b, opts({ audience: 'external' }));
    expect(v.tried.items.map((i) => [i.kind, i.text])).toEqual([
      ['ruled-out', 'Not the database'],
      ['applied', 'Restart the origin pool'],
    ]);
    expect(v.pending.items.map((i) => i.kind)).toEqual(['decision', 'suggested']);
  });

  it('treats the historical remediation-executed basis as applied', () => {
    const v = buildCatchUp(brief({ open: [item(-1, 'Ran the fix', 'remediation-executed')] }), opts());
    expect(v.tried.items[0].kind).toBe('applied');
    expect(v.pending.items).toEqual([]);
  });

  it('shows a working theory to the room as unconfirmed, under Pending', () => {
    const v = buildCatchUp(b, opts({ audience: 'room' }));
    const u = v.pending.items.filter((i) => i.kind === 'unconfirmed');
    expect(u.map((i) => i.text)).toEqual(['Maybe the cache is cold']);
  });

  it('lists a theory the room is voting on once, as the decision, for the room', () => {
    const voting = brief({
      workingTheory: [item(9, 'Maybe the cache is cold', 'working-theory')],
      awaitingDecision: [{ kind: 'finding', seq: 9, statement: 'Maybe the cache is cold', by: 'Dana Ops', bar: '', tally: '', notEstablished: true }],
    });
    const v = buildCatchUp(voting, opts({ audience: 'room' }));
    expect(v.pending.items.map((i) => [i.seq, i.kind])).toEqual([[9, 'decision']]);
  });

  it('never sends a theory outside as the finding the room is voting on', () => {
    const voting = brief({
      workingTheory: [item(9, 'Maybe the cache is cold', 'working-theory')],
      awaitingDecision: [
        { kind: 'finding', seq: 9, statement: 'Maybe the cache is cold', by: 'Dana Ops', bar: '', tally: '', notEstablished: true },
        { kind: 'proposal', seq: 12, statement: 'Scale the pool', by: 'Ravi IC', bar: '', tally: '', notEstablished: true },
      ],
    });
    const v = buildCatchUp(voting, opts({ audience: 'external' }));
    expect(JSON.stringify(v)).not.toContain('cache is cold');
    expect(v.pending.items.map((i) => i.text)).toEqual(['Scale the pool']);
  });

  it('gives the external audience no working theory anywhere', () => {
    const v = buildCatchUp(b, opts({ audience: 'external' }));
    expect(JSON.stringify(v)).not.toContain('cache is cold');
    expect([...v.known.items, ...v.tried.items, ...v.pending.items].some((i) => i.kind === 'unconfirmed')).toBe(false);
  });
});

describe('buildCatchUp: determinism, bounds and ordering', () => {
  it('returns deep-equal output for the same input', () => {
    const b = brief({ established: [item(1, 'a'), item(2, 'b')], disproved: [item(3, 'c', 'ruled-out-claim')] });
    expect(buildCatchUp(b, opts())).toEqual(buildCatchUp(b, opts()));
  });

  it('orders newest first, cuts at the limit and counts the rest in `more`', () => {
    const b = brief({ established: [1, 2, 3, 4, 5, 6, 7].map((n) => item(n, `finding ${n}`)) });
    const v = buildCatchUp(b, opts());
    expect(v.known.items.map((i) => i.seq)).toEqual([7, 6, 5, 4, 3]);
    expect(v.known.more).toBe(2);
    const small = buildCatchUp(b, opts({ limit: 2 }));
    expect(small.known.items).toHaveLength(2);
    expect(small.known.more).toBe(5);
  });

  it('orders seq -1 remediation after seq-bearing items and pages last', () => {
    const b = brief({
      open: [item(-1, 'Suggested fix', 'remediation-suggested'), item(4, 'Open question', 'awaiting-corroboration')],
      awaitingDecision: [{ kind: 'finding', seq: 20, statement: 'Pick one', by: 'R', bar: '', tally: '', notEstablished: true }],
    });
    const v = buildCatchUp(b, opts({ pages: [{ displayName: 'Sam On-call' }] }));
    expect(v.pending.items.map((i) => [i.seq, i.kind])).toEqual([
      [20, 'decision'],
      [4, 'awaiting-corroboration'],
      [-1, 'suggested'],
      [null, 'unacked-page'],
    ]);
  });

  it('collapses whitespace and caps each text at 240 characters on one line', () => {
    const long = `line one\n\nline   two ${'x'.repeat(400)}`;
    const v = buildCatchUp(brief({ established: [item(1, long)] }), opts());
    const text = v.known.items[0].text;
    expect(text).not.toMatch(/[\n\r\t]/);
    expect(text.startsWith('line one line two ')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(CATCH_UP_MAX_TEXT);
  });
});

describe('buildCatchUp: empty view, pages and compact mode', () => {
  it('is empty when every section is empty', () => {
    expect(buildCatchUp(brief(), opts()).empty).toBe(true);
    expect(buildCatchUp(brief({ established: [item(1, 'x')] }), opts()).empty).toBe(false);
  });

  it('reports pagesIncluded only when the caller supplied pages (even an empty list)', () => {
    expect(buildCatchUp(brief(), opts()).pagesIncluded).toBe(false);
    expect(buildCatchUp(brief(), opts({ pages: [] })).pagesIncluded).toBe(true);
    const v = buildCatchUp(brief(), opts({ pages: [{ displayName: 'Sam' }] }));
    expect(v.empty).toBe(false);
    expect(v.pending.items[0]).toMatchObject({ kind: 'unacked-page', seq: null });
  });

  it('puts the incident label only where it is given', () => {
    expect(buildCatchUp(brief(), opts()).incidentLabel).toBeUndefined();
    expect(buildCatchUp(brief(), opts({ incidentLabel: 'Acme 42' })).incidentLabel).toBe('Acme 42');
  });

  it('compact mode carries only seq, kind and text', () => {
    const v = buildCatchUp(brief({ established: [item(3, 'fact')] }), opts({ compact: true, pages: [{ displayName: 'Sam' }] }));
    expect(Object.keys(v.known.items[0]).sort()).toEqual(['kind', 'seq', 'text']);
    expect(Object.keys(v.pending.items[0]).sort()).toEqual(['kind', 'seq', 'text']);
  });
});

// Rule 3: quarantine is the brief's job, and the view adds no other source.
describe('buildCatchUp over a real frame with a quarantined claim', () => {
  const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
  const summary: FrameIncidentSummary = { title: 'T', severity: 'sev2', status: 'open', alertSource: null, alertEntity: null };
  const T = (m: number): string => new Date(Date.UTC(2026, 9, 17, 9, m, 0)).toISOString();
  const at = (seq: number, b: { type: string; payload: Record<string, unknown> }): FrameEvent => ({ seq, type: b.type, payload: b.payload });

  it('a claim the room quarantined appears nowhere in the view', () => {
    const staged = (seq: number, statement: string) => at(seq, stagedEvent({ actor: dana, claimClass: 'causal', statement, confidence: 0.8 }, T(seq)));
    const admitted = (seq: number, claimSeq: number) => at(seq, admittedEvent({ actor: dana, claimSeq, trigger: 'human-override' }, T(seq)));
    const events: FrameEvent[] = [
      staged(0, 'The queue is the cause'),
      staged(1, 'POISONED context claim'),
      admitted(2, 0),
      admitted(3, 1),
    ];
    const o: AssembleFrameOptions = { gate: { gateEnabled: true }, incident: summary, incidentOpen: true, nowIso: T(20), freshnessMs: 0, version: 1, asOfSeq: 5 };

    const before = buildCatchUp(assembleFrame(events, [], o).brief, opts());
    expect(JSON.stringify(before)).toContain('POISONED context claim');

    const quarantined = [...events, at(4, quarantinedEvent({ targetSeq: 1, trigger: 'tally' }, T(4)))];
    const view = buildCatchUp(assembleFrame(quarantined, [], o).brief, opts());
    expect(JSON.stringify(view)).not.toContain('POISONED');
    expect(JSON.stringify(view)).toContain('The queue is the cause');
  });
});
