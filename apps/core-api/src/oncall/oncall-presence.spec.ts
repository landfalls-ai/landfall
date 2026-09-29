// oncall-presence.spec.ts — the channel's investigation status names a
// suggested fix only when the room's own surfaces would (2026-09-29): another
// investigator's own suggestion, or one of Beacon's resting on evidence it
// read (diagnosis/beacon-suggestions.ts).
import { investigationStatusFromTimeline } from './oncall-presence';

const BEACON = { actorType: 'system', actorId: 'diagnosis-agent' } as const;
const ROOT_CAUSE = 'Release v2.3.1 of web-edge exhausted the origin connection pool.';

const read = (seq: number, resource = 'origin/p99') => ({
  seq,
  ...BEACON,
  type: 'agent.query',
  payload: { source: 'cloudwatch', operation: 'getMetricStatistics', resource },
});
const hypothesis = (seq: number, evidence: string[]) => ({
  seq,
  ...BEACON,
  type: 'agent.hypothesis.raised',
  payload: { statement: ROOT_CAUSE, confidence: 0.7, evidence },
});
const suggestion = (seq: number, description: string) => ({
  seq,
  ...BEACON,
  type: 'agent.remediation.proposed',
  payload: { description, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' },
});

describe('investigationStatusFromTimeline: the suggested fix', () => {
  it('names Beacon\'s fix when its hypothesis cites a read Beacon made', () => {
    const status = investigationStatusFromTimeline([read(1), hypothesis(2, ['origin/p99']), suggestion(3, 'Raise the pool limit.')], true);

    expect(status.phase).toBe('fix suggested');
    expect(status.proposal).toBe('Raise the pool limit.');
  });

  it('leaves out a Beacon fix whose hypothesis cites nothing Beacon read, and says a hypothesis is formed', () => {
    const status = investigationStatusFromTimeline([read(1), hypothesis(2, ['deploy/changes']), suggestion(3, 'Roll back the deploy.')], true);

    expect(status.proposal).toBe('');
    expect(status.phase).toBe('hypothesis formed');
  });

  it('leaves out a suggestion a person posted under Beacon\'s event type', () => {
    const status = investigationStatusFromTimeline(
      [read(1), hypothesis(2, ['origin/p99']), { ...suggestion(3, 'Delete the cache cluster.'), actorType: 'human', actorId: 'user-dana' }],
      true,
    );

    expect(status.proposal).toBe('');
  });

  it('still names another investigator\'s own suggestion, as before', () => {
    const status = investigationStatusFromTimeline(
      [
        read(1),
        hypothesis(2, ['deploy/changes']),
        suggestion(3, 'Roll back the deploy.'),
        { seq: 4, actorType: 'human', actorId: 'user-ravi', type: 'edge.action.proposed', payload: { description: 'Fail over to the replica.', displayName: 'Ravi' } },
      ],
      true,
    );

    expect(status.proposal).toBe('Fail over to the replica.');
  });
});
