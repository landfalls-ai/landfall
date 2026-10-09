// tool-error-taint.spec.ts — feature 20260920-132909 (US1): the disjoint-scope
// fix. An external harness/CLI agent self-reports its own tool-call failure
// (`sourceQueryFailed`, the same trust level already given to `confidence`)
// and it is surfaced on the wire as `toolError` — the identical field name
// Beacon's own `agent.hypothesis.raised` uses, so
// `AdmissionService.stage()`'s taint lookup is producer-agnostic.
import { EDGE_EVENT_TYPES, contributionEvent, type ActorRef } from '../src';

const A: ActorRef = { humanActorId: 'user-a', agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code', displayName: 'Ada', kind: 'member' };
const AT = '2026-09-20T12:00:00Z';

describe('self-reported sourceQueryFailed → wire toolError', () => {
  it('a finding with sourceQueryFailed: true carries toolError: true on the wire', () => {
    const ev = contributionEvent(A, AT, 'finding', { text: 'ecs describeServices failed', resource: 'ecs/service', sourceQueryFailed: true });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.finding);
    expect(ev.payload.toolError).toBe(true);
  });

  it('a finding with NO sourceQueryFailed field carries no toolError marker (untainted, as today)', () => {
    const ev = contributionEvent(A, AT, 'finding', { text: 'p95 rose', resource: 'checkout-service' });
    expect(ev.payload).not.toHaveProperty('toolError');
  });

  it('sourceQueryFailed: false does NOT set toolError (only a literal true self-report counts)', () => {
    const ev = contributionEvent(A, AT, 'finding', { text: 'p95 rose', sourceQueryFailed: false });
    expect(ev.payload).not.toHaveProperty('toolError');
  });

  it('a note (same edge.finding event type) also carries the flag through', () => {
    const ev = contributionEvent(A, AT, 'note', { text: '@jhonny this is a LocalStack Pro-gate error', sourceQueryFailed: true });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.finding);
    expect(ev.payload.contributionKind).toBe('note');
    expect(ev.payload.toolError).toBe(true);
  });

  it('a hypothesis carries the flag through', () => {
    const ev = contributionEvent(A, AT, 'hypothesis', { statement: 'the Pro-gate error is unrelated', sourceQueryFailed: true });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.hypothesis);
    expect(ev.payload.toolError).toBe(true);
  });

  it('a query self-report also carries the flag through, for symmetry', () => {
    const ev = contributionEvent(A, AT, 'query', { source: 'aws', operation: 'describeServices', resource: 'ecs/service', sourceQueryFailed: true });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.query);
    expect(ev.payload.toolError).toBe(true);
  });
});
