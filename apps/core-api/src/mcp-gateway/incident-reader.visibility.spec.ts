// incident-reader.visibility.spec.ts — feature 20260904-095747 (D1, senior
// review finding 3): the hosted connector's shared-context read hands context
// to an AGENT and therefore goes through `agentVisible`, the one chokepoint.
// Half structural (the call must be present in the source), half behavioural.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpIncidentReader as IncidentReader } from './incident-reader';

describe('IncidentReader.sharedContext goes through agentVisible', () => {
  it('structural: incident-reader.ts calls agentVisible from ../vetting/context-filter', () => {
    const src = readFileSync(join(__dirname, 'incident-reader.ts'), 'utf8');
    expect(src).toMatch(/import \{[^}]*agentVisible[^}]*\} from '\.\.\/vetting\/context-filter'/);
    expect(src).toMatch(/agentVisible\(tl\.events/);
  });

  it('behavioural: a gated edge finding by another human is absent from findings and events until admitted', async () => {
    const T = (m: number) => new Date(Date.UTC(2026, 8, 4, 10, m, 0)).toISOString();
    const gated = { seq: 1, type: 'edge.finding', occurredAt: T(1), payload: { humanActorId: 'h-dana', agentInstanceId: 'a-dana', displayName: 'Dana', kind: 'member', text: 'RDS CPU at 91%', gated: true, at: T(1) } };
    const chat = { seq: 2, type: 'chat.message', occurredAt: T(2), payload: { text: 'hello', humanActorId: 'h-lee', displayName: 'Lee', at: T(2) } };
    const events = [gated, chat];
    const incidents = { getTimeline: jest.fn(async () => events) };
    const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on', policy: undefined })) };
    const record = jest.fn(async () => ({ recorded: true, seq: 9 }));
    const moduleRef = { get: jest.fn(() => ({ record })) };
    const reader = new IncidentReader({} as never, incidents as never, admission as never, {} as never, moduleRef as never);
    const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: [], grantId: 'g1' };
    const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1' } };
    const view = await reader.sharedContext(scope as never, incident as never);
    expect(view.findings.some((f: { seq?: number }) => f.seq === 1)).toBe(false);
    expect(view.events.some((e: { seq?: number }) => e.seq === 1)).toBe(false);
    expect(view.events.some((e: { seq?: number }) => e.seq === 2)).toBe(true);
    // the author's own connector still sees it (marked staged by the filter)
    const own = await reader.sharedContext({ ...scope, sub: 'h-dana' } as never, incident as never);
    expect(own.findings.some((f: { seq?: number }) => f.seq === 1)).toBe(true);
    // D8: the read is a pull, recorded for the grant's human under the connector channel
    expect(record).toHaveBeenCalledWith(expect.objectContaining({
      incidentId: 'inc-1',
      route: 'connector',
      channel: 'connector',
      headSeq: 2,
      actor: expect.objectContaining({ kind: 'agent', humanActorId: 'h-lee', agentInstanceId: 'connector:g1' }),
    }));
  });
});
