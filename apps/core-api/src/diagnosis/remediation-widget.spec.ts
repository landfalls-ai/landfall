// remediation-widget.spec.ts — #1103: a tool-call failure must never, by
// itself, be sufficient provenance for an actionable remediation proposal.
//
// Reproduces the reported incident's exact shape: the only `agent.finding` is
// a failed CloudFront-log query ("Failed to query CloudFront error logs due to
// a deserialization error and non-existent log group") whose text happens to
// contain keywords (`error`) that `deriveTrackInputs`' fast-lane regex looks
// for. Before the fix this became a concrete `rollback-origin` proposal with
// fabricated-sounding blast-radius language; after the fix — because
// diagnosis.service.ts/chat-reaction.service.ts now flag such a finding
// `toolError: true` — it must fall through to the honest `kind: 'none'`
// sentinel instead.
import { deriveTrackInputs, type TimelineLike } from './remediation-widget';

const INCIDENT_ID = '019fe79f-5110-7791-8a87-30777719d31f';

describe('#1103: a finding whose sole basis is a tool-call failure is never remediation provenance', () => {
  it('a toolError finding matching the rollback keywords does NOT produce an actionable fast-stabilization proposal', () => {
    const events: TimelineLike[] = [
      {
        seq: 19,
        type: 'agent.finding',
        payload: {
          text: 'Failed to query CloudFront error logs due to a deserialization error and non-existent log group.',
          resource: 'cloudfront/errorlogs',
          toolError: true,
        },
      },
    ];

    const { fast } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('none');
    expect(fast.actionType).toBe('none');
    // The honest sentinel, not a fabricated rollback with invented blast radius.
    expect(fast.blastRadius).toBe('n/a — no action proposed');
    expect(fast.provenance).toEqual([]);
    expect(fast.insufficientEvidence).toBe(true);
  });

  it('the SAME finding text WITHOUT the toolError flag still produces the real rollback-origin proposal (no regression)', () => {
    const events: TimelineLike[] = [
      {
        seq: 19,
        type: 'agent.finding',
        payload: {
          text: 'Deploy at 14:02 correlates with a 5xx error spike — likely regression.',
          resource: 'cloudfront/errorlogs',
        },
      },
    ];

    const { fast } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('action');
    expect(fast.actionType).toBe('rollback-origin');
    expect(fast.provenance).toEqual([{ sourceType: 'finding', sourceSeq: 19, quote: expect.stringContaining('Deploy at 14:02') }]);
  });

  it('a mix of a toolError finding and a real finding still proposes off the real one, ignoring the failure', () => {
    const events: TimelineLike[] = [
      {
        seq: 19,
        type: 'agent.finding',
        payload: {
          text: 'Failed to query CloudFront error logs due to a deserialization error and non-existent log group.',
          resource: 'cloudfront/errorlogs',
          toolError: true,
        },
      },
      {
        seq: 21,
        type: 'agent.finding',
        payload: {
          text: 'origin/p99 latency saturating CPU on the edge fleet — throttling requests.',
          resource: 'origin/p99',
        },
      },
    ];

    const { fast } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('action');
    expect(fast.actionType).toBe('scale-service');
    expect(fast.provenance).toEqual([{ sourceType: 'finding', sourceSeq: 21, quote: expect.stringContaining('origin/p99') }]);
  });

  it('an edge.finding (external agent) carrying toolError is excluded the same way', () => {
    const events: TimelineLike[] = [
      {
        seq: 4,
        type: 'edge.finding',
        payload: { text: '5xx query failed — connection refused.', resource: 'cloudfront/5xxErrorRate', toolError: true },
      },
    ];

    const { fast } = deriveTrackInputs(events, INCIDENT_ID);

    expect(fast.kind).toBe('none');
  });
});
