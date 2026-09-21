// attachments.spec.ts — feature 20260921-101054 (R8/R14, data-model.md
// "Projections"). The room-scope folds are pure and total over FrameEvent[].
import { CONTEXT_ATTACHMENT_KINDS } from '@landfall/contracts';
import { lastRunStartedSeq, latestSteer, projectAttachments, projectListening } from '../src/attachments';
import { FRAME_ATTACHMENT_KINDS, type FrameEvent } from '../src/types';

const dana = { actorId: 'u-dana', displayName: 'Dana Ops' };
const ravi = { actorId: 'u-ravi', displayName: 'Ravi IC' };

// PR review: the six attachment kinds used to be hand-duplicated between this
// library and `@landfall/contracts`. `FRAME_ATTACHMENT_KINDS` is now DERIVED
// from `CONTEXT_ATTACHMENT_KINDS` (types.ts), so this pins that relationship
// rather than re-asserting a hardcoded list that could drift right back.
describe('FRAME_ATTACHMENT_KINDS — derived from @landfall/contracts, never re-duplicated', () => {
  it('is byte-identical to CONTEXT_ATTACHMENT_KINDS', () => {
    expect(FRAME_ATTACHMENT_KINDS).toEqual(CONTEXT_ATTACHMENT_KINDS);
  });
});

function attached(seq: number, kind: string, ref: Record<string, unknown>, label: string, who = dana): FrameEvent {
  return { seq, type: 'context.attached', actorType: 'human', actorId: who.actorId, payload: { kind, ref, label, displayName: who.displayName } };
}
function detached(seq: number, attachedSeq: number, who = dana): FrameEvent {
  return { seq, type: 'context.detached', actorType: 'human', actorId: who.actorId, payload: { attachedSeq, displayName: who.displayName } };
}

describe('projectAttachments — attached minus detached', () => {
  it('keeps seq, kind, ref, label and the attacher (id from the row, name from the stamp)', () => {
    const out = projectAttachments([attached(3, 'repo', { owner: 'landfalls-ai', repo: 'landfall' }, 'landfalls-ai/landfall')]);
    expect(out).toEqual([
      { seq: 3, kind: 'repo', ref: { owner: 'landfalls-ai', repo: 'landfall' }, label: 'landfalls-ai/landfall', by: { humanActorId: 'u-dana', displayName: 'Dana Ops' } },
    ]);
  });

  it('a detach naming the attached seq removes it; a detach naming nothing live is a no-op', () => {
    const events = [
      attached(1, 'component', { elementId: 'el-core-api' }, 'core-api'),
      attached(2, 'source', { source: 'datadog' }, 'Datadog', ravi),
      detached(3, 1, ravi),
      detached(4, 99),
    ];
    expect(projectAttachments(events).map((a) => [a.seq, a.kind])).toEqual([[2, 'source']]);
  });

  it('a new window implicitly detaches the previous window and nothing else', () => {
    const events = [
      attached(1, 'window', { since: '2026-09-21T09:00:00Z', until: '2026-09-21T10:00:00Z' }, '09:00–10:00'),
      attached(2, 'repo', { owner: 'o', repo: 'r' }, 'o/r'),
      attached(3, 'window', { since: '2026-09-21T09:30:00Z', until: '2026-09-21T10:30:00Z' }, '09:30–10:30', ravi),
    ];
    const out = projectAttachments(events);
    expect(out.map((a) => a.seq)).toEqual([2, 3]);
    expect(out[1]).toMatchObject({ kind: 'window', ref: { since: '2026-09-21T09:30:00Z', until: '2026-09-21T10:30:00Z' }, by: { humanActorId: 'u-ravi' } });
  });

  it('is total: unknown kinds, rows without a seq, rows without an actor and non-string ref values are skipped, never thrown on', () => {
    const events: FrameEvent[] = [
      attached(1, 'bookmark', { url: 'x' }, 'not a kind'),
      { type: 'context.attached', actorId: 'u-dana', payload: { kind: 'repo', ref: { owner: 'o', repo: 'r' }, label: 'no seq' } },
      { seq: 2, type: 'context.attached', payload: { kind: 'repo', ref: { owner: 'o', repo: 'r' }, label: 'no actor' } },
      { seq: 3, type: 'context.attached', actorId: 'u-dana', payload: { kind: 'past_incident', ref: { incidentId: 'inc-1', nested: { a: 1 }, n: 7 } } },
      { seq: 4, type: 'context.detached', actorId: 'u-dana', payload: { attachedSeq: 'nope' } },
    ];
    expect(projectAttachments(events)).toEqual([
      { seq: 3, kind: 'past_incident', ref: { incidentId: 'inc-1', n: '7' }, label: '', by: { humanActorId: 'u-dana' } },
    ]);
  });

  it('folds an unsorted page the same way as a sorted one, and returns oldest first', () => {
    const sorted = [attached(1, 'repo', { owner: 'o', repo: 'a' }, 'a'), detached(2, 1), attached(3, 'repo', { owner: 'o', repo: 'b' }, 'b')];
    const shuffled = [sorted[2]!, sorted[0]!, sorted[1]!];
    expect(projectAttachments(shuffled)).toEqual(projectAttachments(sorted));
    expect(projectAttachments(shuffled).map((a) => a.label)).toEqual(['b']);
  });

  it('truncates an oversized ref value (defence in depth for a row appended before the schema bound existed)', () => {
    const oversized = 'x'.repeat(500);
    const out = projectAttachments([attached(1, 'artifact', { artifactId: oversized }, 'old row')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.ref['artifactId']).toHaveLength(200);
    expect(out[0]!.ref['artifactId']).toBe(oversized.slice(0, 200));
  });

  it('falls back to the payload humanActorId when the row carries no actorId, and carries a server-set stale flag', () => {
    const out = projectAttachments([{ seq: 1, type: 'context.attached', payload: { kind: 'component', ref: { elementId: 'gone' }, label: 'old', humanActorId: 'u-x', stale: true } }]);
    expect(out).toEqual([{ seq: 1, kind: 'component', ref: { elementId: 'gone' }, label: 'old', by: { humanActorId: 'u-x' }, stale: true }]);
  });
});

describe('projectListening — default true, newest change wins', () => {
  const toggle = (seq: number, listening: unknown): FrameEvent => ({ seq, type: 'beacon.listening.changed', actorId: 'u-dana', payload: { listening } });

  it('is true with no change recorded', () => {
    expect(projectListening([])).toBe(true);
    expect(projectListening([attached(1, 'repo', { owner: 'o', repo: 'r' }, 'o/r')])).toBe(true);
  });

  it('reads the newest boolean, by seq, ignoring a malformed row', () => {
    expect(projectListening([toggle(1, false)])).toBe(false);
    expect(projectListening([toggle(1, false), toggle(2, true)])).toBe(true);
    expect(projectListening([toggle(2, true), toggle(1, false)])).toBe(true);
    expect(projectListening([toggle(1, false), toggle(2, 'yes')])).toBe(false);
  });
});

describe('latestSteer — the newest steer after a seq', () => {
  const steer = (seq: number, focus: string, who = dana): FrameEvent => ({ seq, type: 'steer.recorded', actorId: who.actorId, payload: { focus, displayName: who.displayName } });
  const runStarted = (seq: number): FrameEvent => ({ seq, type: 'agent.run.started', actorType: 'system', payload: { runId: `run-${seq}` } });

  it('returns the newest steer with who asked, or undefined when there is none', () => {
    expect(latestSteer([])).toBeUndefined();
    expect(latestSteer([steer(1, 'the CDN'), steer(3, '  the origin pool ', ravi), steer(2, 'DNS')])).toEqual({
      focus: 'the origin pool',
      by: { humanActorId: 'u-ravi', displayName: 'Ravi IC' },
      seq: 3,
    });
  });

  it('only counts a steer strictly newer than sinceSeq, so a consumed steer is not re-applied', () => {
    const events = [steer(1, 'the CDN'), runStarted(2), steer(3, 'the origin pool')];
    expect(lastRunStartedSeq(events)).toBe(2);
    expect(latestSteer(events, lastRunStartedSeq(events))?.focus).toBe('the origin pool');
    expect(latestSteer([steer(1, 'the CDN'), runStarted(2)], 2)).toBeUndefined();
    expect(latestSteer([steer(2, 'x')], 2)).toBeUndefined();
    expect(lastRunStartedSeq([])).toBe(-1);
  });

  it('skips an empty focus and a row with no actor', () => {
    expect(latestSteer([steer(1, '   ')])).toBeUndefined();
    expect(latestSteer([{ seq: 1, type: 'steer.recorded', payload: { focus: 'x' } }])).toBeUndefined();
  });
});
