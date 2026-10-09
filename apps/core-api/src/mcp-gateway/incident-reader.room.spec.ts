// incident-reader.room.spec.ts — `get_room`'s reader (specs/20261008-150000-edge-components
// FR-10): one bounded timeline read, the connector's visibility rule, quarantine, and
// nothing but display names leaving the reader.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpIncidentReader as IncidentReader } from './incident-reader';

const T = (m: number) => new Date(Date.UTC(2026, 9, 8, 15, m, 0)).toISOString();

function build(events: unknown[], state: Record<string, unknown> = { status: 'investigating', severity: 'SEV2' }) {
  const incidents = {
    getTimeline: jest.fn(async () => events),
    getState: jest.fn(async () => ({ state })),
  };
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on', policy: undefined })) };
  const record = jest.fn(async () => ({ recorded: true, seq: 9 }));
  const moduleRef = { get: jest.fn(() => ({ record })) };
  const reader = new IncidentReader({} as never, incidents as never, admission as never, {} as never, moduleRef as never, {} as never, {} as never);
  return { reader, incidents, record };
}

const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: ['mcp:read'], grantId: 'g1', incidentScope: 'organization' };
const incident = { incidentId: '0d3c2f4e-1b2a-4c5d-8e9f-001122334455', ref: { displayId: 'Acme 168', number: 168, title: 'cloudfront-5xx-high' }, lifecycle: 'ongoing' };

describe('McpIncidentReader.room', () => {
  it('structural: goes through the same visibility helper as every agent-facing read', () => {
    const src = readFileSync(join(__dirname, 'incident-reader.ts'), 'utf8');
    const body = src.slice(src.indexOf('async room('), src.indexOf('THE ONE WRITE'));
    expect(body).toContain('this.visibleTo(scope, tl.events, gate)');
    expect(body).toContain('quarantinedSeqs');
    expect(body).toContain('this.recordConnectorPull(');
  });

  it('builds the card from one timeline read: header, focus, people, latest contributions, timeline', async () => {
    const events = [
      { seq: 0, type: 'incident.opened', occurredAt: T(0), payload: { title: 'cloudfront-5xx-high', displayName: 'Carol' } },
      { seq: 1, type: 'edge.participant.joined', occurredAt: T(1), payload: { humanActorId: 'h-bob', agentInstanceId: 'a-bob', displayName: 'Bob', kind: 'member', edgeAgentLabel: 'Claude Code' } },
      { seq: 2, type: 'steer.recorded', occurredAt: T(2), payload: { focus: 'web-edge', displayName: 'Carol' } },
      { seq: 3, type: 'chat.message', occurredAt: T(3), payload: { text: 'Rollback of web-edge is ready.', humanActorId: 'h-carol', displayName: 'Carol', kind: 'member' } },
      { seq: 4, type: 'agent.step', occurredAt: T(4), actorType: 'system', payload: { text: 'step 6 of 9', runSeq: 0 } },
    ];
    const { reader, incidents, record } = build(events);
    const view = await reader.room(scope as never, incident as never);

    expect(incidents.getTimeline).toHaveBeenCalledTimes(1);
    expect(view).toMatchObject({ incident: 'Acme 168', title: 'cloudfront-5xx-high', status: 'investigating', severity: 'SEV2', phase: 'investigating' });
    expect(view.people.map((p) => p.name)).toEqual(['Bob', 'Carol']);
    expect(view.people[0]).toMatchObject({ via: 'Claude Code', presence: expect.any(String) });
    expect(view.people[1].latest?.text).toBe('Rollback of web-edge is ready.');
    // Beacon's checklist step is background, not something said to the room.
    expect(view.timeline.map((e) => e.seq)).toEqual([3]);
    // A read that hands context to an agent is recorded as a pull.
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ route: 'connector', channel: 'connector' }));
    // No raw identifier leaves: not the incident id, not an actor id.
    const json = JSON.stringify(view);
    expect(json).not.toContain(incident.incidentId);
    expect(json).not.toContain('h-bob');
    expect(json).not.toContain('a-bob');
  });

  it("does not show another person's gated finding until it is admitted", async () => {
    const events = [
      { seq: 1, type: 'edge.finding', occurredAt: T(1), payload: { humanActorId: 'h-dana', agentInstanceId: 'a-dana', displayName: 'Dana', kind: 'member', text: 'RDS CPU at 91%', gated: true, at: T(1) } },
    ];
    const { reader } = build(events);
    const view = await reader.room(scope as never, incident as never);
    expect(JSON.stringify(view)).not.toContain('RDS CPU at 91%');
  });
});
