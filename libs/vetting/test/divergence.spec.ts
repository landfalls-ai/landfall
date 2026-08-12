// divergence.spec.ts — feature 20260812-010632, T039-T041. Pure, no I/O, no
// clock beyond the injected `now`, mirroring claims.spec.ts's own conventions
// (`wrap()` for seq assignment, real builders for staged/position/verified
// events — never a hand-rolled shortcut around the real admission fold).
import {
  computeDivergence,
  establishedSubjects,
  extractQuerySubject,
  positionEvent,
  stagedEvent,
  verifiedEvent,
  type ActorRef,
  type VettingEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): VettingEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
function edgeQuery(agentInstanceId: string, resource: string | undefined): VettingEvent {
  return wrap({ type: 'edge.query', payload: { agentInstanceId, resource } });
}
const T = (m: number): string => new Date(Date.UTC(2026, 7, 12, 22, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

describe('extractQuerySubject', () => {
  it('normalizes a query event resource (trim + lowercase)', () => {
    const e = wrap({ type: 'edge.query', payload: { resource: '  CloudFront/5xxErrorRate  ' } });
    expect(extractQuerySubject(e)).toBe('cloudfront/5xxerrorrate');
  });

  it('is null for a non-query event type', () => {
    expect(extractQuerySubject(wrap({ type: 'chat.message', payload: { resource: 'x' } }))).toBeNull();
  });

  it('is null when resource is absent or blank — the ambiguous case', () => {
    expect(extractQuerySubject(wrap({ type: 'edge.query', payload: {} }))).toBeNull();
    expect(extractQuerySubject(wrap({ type: 'edge.query', payload: { resource: '   ' } }))).toBeNull();
  });
});

describe('establishedSubjects', () => {
  function admittedCausalClaim(resource: string) {
    seq = 0;
    const queryEv = edgeQuery('edge-a1', resource); // seq 0 — the cited evidence
    const tl = [
      queryEv,
      // authored by the AGENT, corroborated by a MEMBER — matching claims.spec.ts's
      // own passing "platform verification + one member corroboration" pattern.
      // Author and corroborator must be DIFFERENT actors: admission.ts excludes an
      // author's own position from the tally (invariant 8) — using the same actor
      // for both would leave this claim permanently unsupported, not admitted.
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', provenance: [{ sourceType: 'telemetry', sourceSeq: 0, quote: resource }], actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: dana }, T(6))),
      wrap(verifiedEvent({ claimSeq: 1, outcome: 'succeeded', descriptorRef: 'd1', detail: 'x' }, T(7))),
    ];
    return tl;
  }

  it('empty timeline → empty set (silence condition)', () => {
    expect(establishedSubjects([])).toEqual(new Set());
  });

  it('a staged-but-not-admitted claim contributes nothing', () => {
    seq = 0;
    const queryEv = edgeQuery('edge-a1', 'cloudfront/5xxerrorrate');
    const tl = [queryEv, wrap(stagedEvent({ claimClass: 'causal', statement: 's', provenance: [{ sourceType: 'telemetry', sourceSeq: 0, quote: 'x' }], actor: bot }, T(5)))];
    expect(establishedSubjects(tl).size).toBe(0);
  });

  it('an admitted causal claim resolves its provenance sourceSeq to the cited resource', () => {
    const tl = admittedCausalClaim('cloudfront/5xxerrorrate');
    expect(establishedSubjects(tl)).toEqual(new Set(['cloudfront/5xxerrorrate']));
  });

  it('two admitted causal claims about different subjects → union (edge case)', () => {
    seq = 0;
    const q1 = edgeQuery('edge-a1', 'cloudfront/5xxerrorrate'); // seq 0
    const q2 = edgeQuery('edge-a1', 'core-api/logs'); // seq 1
    const tl = [
      q1,
      q2,
      wrap(stagedEvent({ claimClass: 'causal', statement: 's1', provenance: [{ sourceType: 'telemetry', sourceSeq: 0, quote: 'x' }], actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 2, position: 'corroborate', actor: dana }, T(6))),
      wrap(verifiedEvent({ claimSeq: 2, outcome: 'succeeded', descriptorRef: 'd1', detail: 'x' }, T(7))),
      wrap(stagedEvent({ claimClass: 'causal', statement: 's2', provenance: [{ sourceType: 'telemetry', sourceSeq: 1, quote: 'y' }], actor: bot }, T(8))),
      wrap(positionEvent({ claimSeq: 5, position: 'corroborate', actor: dana }, T(9))),
      wrap(verifiedEvent({ claimSeq: 5, outcome: 'succeeded', descriptorRef: 'd1', detail: 'y' }, T(10))),
    ];
    expect(establishedSubjects(tl)).toEqual(new Set(['cloudfront/5xxerrorrate', 'core-api/logs']));
  });
});

describe('computeDivergence — T040/T041', () => {
  function roomWithAdmittedClaim(resource: string): VettingEvent[] {
    seq = 0;
    const queryEv = edgeQuery('diagnosis-agent', resource); // agent.query-shaped evidence, seq 0
    return [
      { ...queryEv, type: 'agent.query' },
      wrap(stagedEvent({ claimClass: 'causal', statement: 's', provenance: [{ sourceType: 'telemetry', sourceSeq: 0, quote: resource }], actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: dana }, T(6))),
      wrap(verifiedEvent({ claimSeq: 1, outcome: 'succeeded', descriptorRef: 'd1', detail: 'x' }, T(7))),
    ];
  }

  it('silent when no admitted causal claim exists (FR-025)', () => {
    const tl = [edgeQuery('edge-a1', 'unrelated/thing'), edgeQuery('edge-a1', 'unrelated/thing'), edgeQuery('edge-a1', 'unrelated/thing')];
    expect(computeDivergence(tl, 'edge-a1')).toEqual({ diverging: false });
  });

  it('silent when agentInstanceId is not the one reading (scoped per investigator)', () => {
    const tl = [
      ...roomWithAdmittedClaim('cloudfront/5xxerrorrate'),
      edgeQuery('edge-OTHER', 'unrelated/thing'),
      edgeQuery('edge-OTHER', 'unrelated/thing'),
      edgeQuery('edge-OTHER', 'unrelated/thing'),
    ];
    expect(computeDivergence(tl, 'edge-a1', { threshold: 3 })).toEqual({ diverging: false });
  });

  it('3 consecutive off-subject reads (default threshold) → diverging, subjects populated', () => {
    const tl = [
      ...roomWithAdmittedClaim('cloudfront/5xxerrorrate'),
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', 'unrelated/thing'),
    ];
    expect(computeDivergence(tl, 'edge-a1')).toEqual({
      diverging: true,
      establishedSubject: 'cloudfront/5xxerrorrate',
      observedSubject: 'unrelated/thing',
    });
  });

  it('2 off-subject reads (below default threshold 3) → not yet diverging', () => {
    const tl = [...roomWithAdmittedClaim('cloudfront/5xxerrorrate'), edgeQuery('edge-a1', 'unrelated/thing'), edgeQuery('edge-a1', 'unrelated/thing')];
    expect(computeDivergence(tl, 'edge-a1')).toEqual({ diverging: false });
  });

  it('an on-subject read resets the consecutive run to zero (2026-08-12 clarification, strict-consecutive)', () => {
    const tl = [
      ...roomWithAdmittedClaim('cloudfront/5xxerrorrate'),
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', 'cloudfront/5xxerrorrate'), // on-subject — resets
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', 'unrelated/thing'),
    ];
    // run is 2 at the end (post-reset), below threshold 3
    expect(computeDivergence(tl, 'edge-a1')).toEqual({ diverging: false });
  });

  it('an ambiguous read (no resource) advances neither direction (edge case)', () => {
    const tl = [
      ...roomWithAdmittedClaim('cloudfront/5xxerrorrate'),
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', undefined), // ambiguous — no-op
      edgeQuery('edge-a1', 'unrelated/thing'),
      edgeQuery('edge-a1', undefined), // ambiguous — no-op
      edgeQuery('edge-a1', 'unrelated/thing'),
    ];
    // run reaches 3 despite two ambiguous reads interleaved — they do not reset it
    expect(computeDivergence(tl, 'edge-a1')).toEqual({
      diverging: true,
      establishedSubject: 'cloudfront/5xxerrorrate',
      observedSubject: 'unrelated/thing',
    });
  });

  it('a lower explicit threshold fires sooner', () => {
    const tl = [...roomWithAdmittedClaim('cloudfront/5xxerrorrate'), edgeQuery('edge-a1', 'unrelated/thing')];
    expect(computeDivergence(tl, 'edge-a1', { threshold: 1 })).toEqual({
      diverging: true,
      establishedSubject: 'cloudfront/5xxerrorrate',
      observedSubject: 'unrelated/thing',
    });
  });

  it('the diagnosis agent\'s own agent.query events are never scored for the edge investigator\'s divergence (FR-021 scope)', () => {
    // Three agent.query events citing an unrelated resource must NOT count toward
    // edge-a1's divergence — only edge.query events do.
    const tl = [
      ...roomWithAdmittedClaim('cloudfront/5xxerrorrate'),
      { ...edgeQuery('diagnosis-agent', 'unrelated/thing'), type: 'agent.query' },
      { ...edgeQuery('diagnosis-agent', 'unrelated/thing'), type: 'agent.query' },
      { ...edgeQuery('diagnosis-agent', 'unrelated/thing'), type: 'agent.query' },
    ];
    expect(computeDivergence(tl, 'edge-a1')).toEqual({ diverging: false });
    expect(computeDivergence(tl, 'diagnosis-agent')).toEqual({ diverging: false }); // also not edge.query-typed
  });
});
