// subject.spec.ts — feature 20260904-095747 (D6, FR-018, T033): the subject
// of a memory entry comes from the claim's structured origin, never from the
// words of its statement. One case per branch, plus the fallback and the
// bounded claim→claim walk.
import type { Claim } from '@landfall/vetting';
import { deriveSubject, type SubjectSourceEvent } from '../src/subject';

const INC = '0f6a0c7e-2d9b-4c1a-9c55-1b2f3a4d5e6f';

function claim(provenance: Claim['provenance'], statement = 'checkout-api returned 5xx because the pool was exhausted'): Claim {
  return {
    seq: 50,
    class: 'causal',
    author: { humanActorId: 'u-1', agentInstanceId: '', displayName: 'Dana', kind: 'member' },
    statement,
    provenance,
    state: 'admitted',
    contradicts: [],
    history: [],
    at: '2026-09-04T10:00:00.000Z',
  };
}

const events: SubjectSourceEvent[] = [
  { seq: 0, type: 'incident.triggered', payload: { source: 'datadog', title: 'CPU high on checkout', entity: { kind: 'service', id: 'checkout-api' } } },
  { seq: 1, type: 'agent.finding', payload: { text: 'pool exhausted', resource: 'checkout-api' } },
  { seq: 2, type: 'edge.finding', payload: { text: 'saw it too', resource: 'payments-db' } },
  { seq: 3, type: 'agent.query', payload: { source: 'cloudwatch', operation: 'getMetricData', resource: 'x' } },
  { seq: 4, type: 'edge.query', payload: { source: 'datadog', operation: 'query', resource: 'y' } },
  { seq: 5, type: 'agent.hypothesis.raised', payload: { statement: 'a hypothesis carries no resource' } },
  { seq: 6, type: 'chat.message', payload: { text: 'free text is never a subject' } },
  { seq: 7, type: 'claim.staged', payload: { statement: 'nested', provenance: [{ sourceType: 'finding', sourceSeq: 2, quote: 'q' }] } },
  { seq: 8, type: 'claim.staged', payload: { statement: 'cycle a', provenance: [{ sourceType: 'claim', sourceSeq: 9, quote: 'q' }] } },
  { seq: 9, type: 'claim.staged', payload: { statement: 'cycle b', provenance: [{ sourceType: 'claim', sourceSeq: 8, quote: 'q' }] } },
  { seq: 10, type: 'incident.triggered', payload: { source: 'grafana', title: 'Grafana alert', entity: 'unknown' } },
  { seq: 11, type: 'agent.finding', payload: { text: 'a finding with no resource field' } },
];

describe('deriveSubject (FR-018)', () => {
  it("an agent.finding's resource is a service", () => {
    expect(deriveSubject(claim([{ sourceType: 'finding', sourceSeq: 1, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'service', subjectKey: 'checkout-api' });
  });

  it("an edge.finding's resource is a service", () => {
    expect(deriveSubject(claim([{ sourceType: 'finding', sourceSeq: 2, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'service', subjectKey: 'payments-db' });
  });

  it("the trigger's entity is an alert pattern — the resolved {kind,id} form", () => {
    expect(deriveSubject(claim([{ sourceType: 'telemetry', sourceSeq: 0, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'alert_pattern', subjectKey: 'service:checkout-api' });
  });

  it("the trigger's alert name is the alert pattern when the entity was never resolved", () => {
    expect(deriveSubject(claim([{ sourceType: 'telemetry', sourceSeq: 10, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'alert_pattern', subjectKey: 'Grafana alert' });
  });

  it("a query's source is a vendor (agent and edge alike)", () => {
    expect(deriveSubject(claim([{ sourceType: 'telemetry', sourceSeq: 3, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'vendor', subjectKey: 'cloudwatch' });
    expect(deriveSubject(claim([{ sourceType: 'telemetry', sourceSeq: 4, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'vendor', subjectKey: 'datadog' });
  });

  it('provenance order decides when several origins are cited', () => {
    const c = claim([
      { sourceType: 'telemetry', sourceSeq: 3, quote: 'q' },
      { sourceType: 'finding', sourceSeq: 1, quote: 'q' },
    ]);
    expect(deriveSubject(c, events, INC)).toEqual({ subjectType: 'vendor', subjectKey: 'cloudwatch' });
  });

  it('skips an origin that carries nothing structured and keeps walking', () => {
    const c = claim([
      { sourceType: 'hypothesis', sourceSeq: 5, quote: 'q' },
      { sourceType: 'finding', sourceSeq: 11, quote: 'q' },
      { sourceType: 'finding', sourceSeq: 2, quote: 'q' },
    ]);
    expect(deriveSubject(c, events, INC)).toEqual({ subjectType: 'service', subjectKey: 'payments-db' });
  });

  it('follows a claim → claim reference to its origin', () => {
    expect(deriveSubject(claim([{ sourceType: 'claim', sourceSeq: 7, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'service', subjectKey: 'payments-db' });
  });

  it('a claim cycle terminates and falls back', () => {
    expect(deriveSubject(claim([{ sourceType: 'claim', sourceSeq: 8, quote: 'q' }]), events, INC)).toEqual({ subjectType: 'other', subjectKey: `incident-${INC}` });
  });

  it('falls back to the source incident — never to statement words (AS5)', () => {
    const noProvenance = deriveSubject(claim([], 'checkout-api pool exhaustion caused the 5xx'), events, INC);
    expect(noProvenance).toEqual({ subjectType: 'other', subjectKey: `incident-${INC}` });
    const hypothesisOnly = deriveSubject(claim([{ sourceType: 'hypothesis', sourceSeq: 5, quote: 'q' }]), events, INC);
    expect(hypothesisOnly).toEqual({ subjectType: 'other', subjectKey: `incident-${INC}` });
    const chatOnly = deriveSubject(claim([{ sourceType: 'chat', sourceSeq: 6, quote: 'free text' }]), events, INC);
    expect(chatOnly.subjectKey).not.toMatch(/free|text|checkout|pool/);
    const danglingSeq = deriveSubject(claim([{ sourceType: 'finding', sourceSeq: 999, quote: 'q' }]), events, INC);
    expect(danglingSeq.subjectType).toBe('other');
  });

  it('is pure: the same inputs give the same subject, and the inputs are not mutated', () => {
    const c = claim([{ sourceType: 'finding', sourceSeq: 1, quote: 'q' }]);
    const snapshot = JSON.stringify({ c, events });
    expect(deriveSubject(c, events, INC)).toEqual(deriveSubject(c, events, INC));
    expect(JSON.stringify({ c, events })).toBe(snapshot);
  });
});
