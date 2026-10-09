// incident-reader.suggestions.spec.ts — the MCP connector lists a suggested
// fix only when the room's own surfaces would (2026-09-29): another
// investigator's own suggestion, or one of Beacon's resting on a hypothesis
// that cites a resource Beacon actually read (diagnosis/beacon-suggestions.ts).
// Every `agent.remediation.proposed` used to be listed as the Diagnosis
// Agent's suggestion, including fixes the remediation lanes refused.
import { McpIncidentReader as IncidentReader } from './incident-reader';

const T = (m: number) => new Date(Date.UTC(2026, 8, 29, 10, m, 0)).toISOString();
const BEACON = { actorType: 'system', actorId: 'diagnosis-agent' } as const;
const ROOT_CAUSE = 'Release v2.3.1 of web-edge exhausted the origin connection pool.';

function readerOver(events: unknown[]) {
  const incidents = {
    getTimeline: jest.fn(async () => events),
    getState: jest.fn(async () => ({ state: { status: 'open', severity: 'sev2' } })),
  };
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: false, mode: 'off', policy: undefined })) };
  const moduleRef = { get: jest.fn(() => ({ record: jest.fn(async () => ({ recorded: false })) })) };
  const reader = new IncidentReader({} as never, incidents as never, admission as never, {} as never, moduleRef as never, {} as never, {} as never);
  const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: [], grantId: 'g1' };
  const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1', title: 'Checkout errors' }, lifecycle: 'ongoing' };
  return { reader, scope: scope as never, incident: incident as never };
}

const read = (seq: number, resource = 'origin/p99') => ({
  seq,
  ...BEACON,
  type: 'agent.query',
  occurredAt: T(seq),
  payload: { source: 'cloudwatch', operation: 'getMetricStatistics', resource },
});
const hypothesis = (seq: number, evidence: string[]) => ({
  seq,
  ...BEACON,
  type: 'agent.hypothesis.raised',
  occurredAt: T(seq),
  payload: { statement: ROOT_CAUSE, confidence: 0.7, evidence },
});
const suggestion = (seq: number, description: string) => ({
  seq,
  ...BEACON,
  type: 'agent.remediation.proposed',
  occurredAt: T(seq),
  payload: { description, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' },
});

describe('McpIncidentReader: suggested fixes', () => {
  it('a Beacon fix resting on a hypothesis that cites nothing Beacon read is not listed, and the incident has no open suggestion', async () => {
    const { reader, scope, incident } = readerOver([read(1), hypothesis(2, ['deploy/changes']), suggestion(3, 'Roll back the deploy.')]);

    const context = await reader.sharedContext(scope, incident);
    expect(context.proposedFixes).toEqual([]);
    const summary = await reader.summary(scope, incident);
    expect(summary.summary).not.toMatch(/Suggested fix|Roll back the deploy/);
    const status = await reader.status(scope, incident);
    expect(status.openSuggestion).toBe(false);
    expect(status.phase).toBe('hypothesis formed');
  });

  it('a Beacon fix resting on evidence Beacon read is listed, and so is another investigator\'s own suggestion', async () => {
    const { reader, scope, incident } = readerOver([
      read(1),
      hypothesis(2, ['origin/p99']),
      suggestion(3, 'Raise the pool limit.'),
      { seq: 4, actorType: 'human', actorId: 'h-ravi', type: 'edge.action.proposed', occurredAt: T(4), payload: { description: 'Fail over to the replica.', displayName: 'Ravi' } },
      { ...suggestion(5, 'Delete the cache cluster.'), actorType: 'human', actorId: 'h-dana' },
    ]);

    const context = await reader.sharedContext(scope, incident);
    expect(context.proposedFixes.map((f) => [f.description, f.proposedBy])).toEqual([
      ['Raise the pool limit.', 'Diagnosis Agent'],
      ['Fail over to the replica.', 'Ravi'],
    ]);
    const status = await reader.status(scope, incident);
    expect(status.openSuggestion).toBe(true);
    expect(status.phase).toBe('fix suggested');
  });
});
