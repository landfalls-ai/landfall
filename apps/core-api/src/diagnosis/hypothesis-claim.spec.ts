// hypothesis-claim.spec.ts — Beacon's causal claim reads as the hypothesis
// itself. It used to be staged as `Hypothesis (seq N): <quote>`, and that raw
// sequence number showed in the Context cards, the postmortem's Established
// findings and, verbatim, the Cause line of the stakeholder update draft.
import { buildStatusUpdate } from '@landfall/comms';
import { hypothesisClaimEvent, hypothesisStatement } from './hypothesis-claim';

const AT = '2026-09-29T10:00:00.000Z';
const LONG =
  'Release v2.3.1 of web-edge lowered the origin connection pool limit from 200 to 20, so checkout requests queue ' +
  'behind the pool and time out at the load balancer, which the CDN reports as 502s in eu-west-1.';

const timeline = [
  { seq: 4, type: 'agent.finding', payload: { text: 'Pool waits rose at 14:02.', resource: 'origin/p99' } },
  { seq: 5, type: 'agent.hypothesis.raised', payload: { statement: LONG, confidence: 0.8, evidence: ['origin/p99'] } },
];

describe('hypothesisClaimEvent', () => {
  it('stages the hypothesis in its own words, with the link to it in provenance, never a seq prefix', () => {
    const quote = LONG.slice(0, 160);
    const ev = hypothesisClaimEvent(timeline, 5, quote, AT);

    expect(ev.type).toBe('claim.staged');
    expect(ev.payload.statement).toBe(LONG);
    expect(String(ev.payload.statement)).not.toMatch(/seq|Hypothesis \(/i);
    expect(ev.payload.claimClass).toBe('causal');
    expect(ev.payload.provenance).toEqual([{ sourceType: 'hypothesis', sourceSeq: 5, quote }]);
    expect(ev.payload).toMatchObject({ agentInstanceId: 'diagnosis-agent', kind: 'agent', displayName: 'Diagnosis Agent' });
  });

  it('uses the full statement, not the shortened provenance quote', () => {
    const quote = LONG.slice(0, 160);
    expect(LONG.length).toBeGreaterThan(160);
    expect(hypothesisStatement(timeline, 5, quote)).toBe(LONG);
  });

  it('falls back to the quote when the hypothesis is not in the timeline read', () => {
    expect(hypothesisStatement(timeline, 99, '  the pool limit was lowered  ')).toBe('the pool limit was lowered');
    // A seq that names some other event is not a hypothesis.
    expect(hypothesisStatement(timeline, 4, 'the pool limit was lowered')).toBe('the pool limit was lowered');
  });

  it('reaches the stakeholder update draft as a plain Cause line', () => {
    const ev = hypothesisClaimEvent(timeline, 5, LONG.slice(0, 160), AT);
    const draft = buildStatusUpdate({
      title: 'Checkout errors',
      severity: 'sev2',
      findings: [{ claimClass: 'causal', statement: String(ev.payload.statement) }],
    });

    const cause = draft.text.split('\n').find((l) => l.startsWith('Cause:')) ?? '';
    expect(cause).toMatch(/^Cause: Release v2\.3\.1 of web-edge/);
    expect(cause).not.toMatch(/seq|\(\s*\d+\s*\)/i);
  });
});
