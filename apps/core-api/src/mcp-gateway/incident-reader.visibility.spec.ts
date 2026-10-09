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
    // The call lives in the one `visibleTo` helper now (fourth review of PR
    // #2174), and every agent-facing read goes through it.
    expect(src).toMatch(/private visibleTo\(/);
    expect(src).toMatch(/return agentVisible\(events as unknown as SeqRow\[\]/);
    expect(src).toMatch(/this\.visibleTo\(scope, tl\.events, gate\)/);
  });

  it('structural: no read hands the RAW timeline to ownershipOf (fourth review of PR #2174)', () => {
    const src = readFileSync(join(__dirname, 'incident-reader.ts'), 'utf8');
    // `ownershipOf` renders each participant's latest activity VERBATIM
    // (`projectActivitySummary`'s describe()), so a raw-timeline call site is a
    // gate bypass even though the row itself is hidden everywhere else.
    expect(src).not.toMatch(/ownershipOf\(tl\.events\)/);
    const callSites = src.match(/this\.ownershipOf\([^)]*\)/g) ?? [];
    expect(callSites.length).toBeGreaterThan(0);
    for (const call of callSites) expect(call).toContain('this.visibleTo(');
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
    const reader = new IncidentReader({} as never, incidents as never, admission as never, {} as never, moduleRef as never, {} as never, {} as never);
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
  it('behavioural: the signal tools go through SignalsService under the grant, and refuse an unadvertised operation before invoking (20260906-204144-data-source-sdk, T027)', async () => {
    const listPlugins = jest.fn(async () => [
      {
        source: 'loki',
        kinds: ['logs'],
        connectionId: 'default',
        operations: [{ operation: 'queryRange', description: 'LogQL over a window', params: { query: 'LogQL' }, kind: 'logs' }],
      },
    ]);
    const invoke = jest.fn(async (source: string, operation: string, params: Record<string, unknown>) => ({
      source,
      operation,
      params,
      fetchedAt: '2026-09-06T14:02:00.000Z',
      raw: { streams: [] },
    }));
    const recordDenied = jest.fn(async () => undefined);
    // An unscoped room: the incident's catalog is the org's, and every read passes the scope check.
    const incidentCatalog = jest.fn(async () => listPlugins());
    const checkIncidentRead = jest.fn(async (_ctx: unknown, _i: string, _s: string, connectionId?: string) => ({
      allowed: true as const,
      ...(connectionId ? { connectionId } : {}),
    }));
    const signals = { listPlugins, incidentCatalog, checkIncidentRead, invoke, recordDenied, requiresInvolvement: () => false };
    const reader = new IncidentReader({} as never, {} as never, {} as never, {} as never, {} as never, signals as never, {} as never);
    const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: ['mcp:read'], grantId: 'g1', incidentScope: { incidentId: 'inc-1' } };
    const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1' } };

    const catalog = await reader.signalCatalog(scope as never, incident as never);
    expect(incidentCatalog).toHaveBeenCalledWith('t', 'inc-1');
    expect(catalog.sources.map((s) => s.source)).toEqual(['loki']);
    expect(catalog.sources[0].kinds).toEqual(['logs']);

    // Advertised: invoked with ctx = { tenantId, actorId: sub }, the incident,
    // and the connector grant as the agent identity.
    const ok = await reader.querySignals(scope as never, incident as never, { source: 'loki', operation: 'queryRange', params: { query: '{app="x"}' }, connection: 'default' });
    expect('refused' in ok).toBe(false);
    expect(invoke).toHaveBeenCalledWith(
      'loki',
      'queryRange',
      { query: '{app="x"}' },
      { tenantId: 't', actorId: 'h-lee', connectionId: 'default' },
      'inc-1',
      { agentInstanceId: 'mcp-grant:g1' },
    );

    // Not advertised: refused before the provider, and recorded as a denial.
    const refused = await reader.querySignals(scope as never, incident as never, { source: 'loki', operation: 'deleteStream' });
    expect(refused).toEqual({ refused: true, reason: 'unknown-operation' });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(recordDenied).toHaveBeenCalledWith(
      { tenantId: 't', actorId: 'h-lee' },
      'loki',
      'deleteStream',
      {},
      'unknown-operation',
      'inc-1',
      { agentInstanceId: 'mcp-grant:g1' },
    );

    // Unknown source: same treatment.
    const unknown = await reader.querySignals(scope as never, incident as never, { source: 'datadog', operation: 'queryMetrics' });
    expect(unknown).toEqual({ refused: true, reason: 'unknown-source' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('behavioural: the signal tools honour the room\'s attached sources exactly as the Edge routes do (20260921-101054 T041)', async () => {
    const entry = (source: string, connectionId: string) => ({
      source,
      kinds: ['metrics'],
      connectionId,
      operations: [{ operation: 'read', description: 'read', params: {}, kind: 'metrics' }],
    });
    // Two AWS connections and Loki are connected; the room attached "AWS web-edge" only.
    const orgCatalog = [entry('cloudwatch', 'web-edge'), entry('guardduty', 'web-edge'), entry('cloudwatch', 'staging'), entry('loki', 'default')];
    const listPlugins = jest.fn(async () => orgCatalog);
    const incidentCatalog = jest.fn(async () => orgCatalog.filter((p) => p.connectionId === 'web-edge'));
    const outside = 'outside-room-scope: loki is not one of the sources attached to this room (AWS web-edge).';
    const checkIncidentRead = jest.fn(async (_ctx: unknown, _i: string, source: string, connectionId?: string) => {
      if (source === 'loki') return { allowed: false as const, code: 'outside-room-scope' as const, reason: outside };
      if (connectionId && connectionId !== 'web-edge') {
        return { allowed: false as const, code: 'outside-room-scope' as const, reason: 'outside-room-scope: the staging connection is not attached to this room.' };
      }
      return { allowed: true as const, connectionId: 'web-edge' };
    });
    const invoke = jest.fn(async (source: string, operation: string, params: Record<string, unknown>) => ({
      source,
      operation,
      params,
      fetchedAt: '2026-09-28T10:00:00.000Z',
      raw: {},
    }));
    const recordDenied = jest.fn(async () => undefined);
    const signals = { listPlugins, incidentCatalog, checkIncidentRead, invoke, recordDenied, requiresInvolvement: () => false };
    const reader = new IncidentReader({} as never, {} as never, {} as never, {} as never, {} as never, signals as never, {} as never);
    const scope = { sub: 'h-maya', displayName: 'Maya', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: ['mcp:read'], grantId: 'g2', incidentScope: { incidentId: 'inc-1' } };
    const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1' } };

    // The catalog is the scoped one, not the org's.
    const catalog = await reader.signalCatalog(scope as never, incident as never);
    expect(catalog.sources.map((s) => `${s.source}/${s.connectionId}`)).toEqual(['cloudwatch/web-edge', 'guardduty/web-edge']);

    // A connected source outside the scope is refused before the provider, with words, and audited.
    const refused = await reader.querySignals(scope as never, incident as never, { source: 'loki', operation: 'read' });
    expect(refused).toEqual({ refused: true, reason: 'outside-room-scope', detail: outside });
    expect(recordDenied).toHaveBeenCalledWith(
      { tenantId: 't', actorId: 'h-maya' },
      'loki',
      'read',
      {},
      'outside-room-scope',
      'inc-1',
      { agentInstanceId: 'mcp-grant:g2' },
    );

    // The scope check gets the caller's context and the catalog already read, so it never lists it again.
    expect(checkIncidentRead).toHaveBeenCalledWith({ tenantId: 't', actorId: 'h-maya' }, 'inc-1', 'loki', undefined, orgCatalog);
    expect(listPlugins).toHaveBeenCalledTimes(1);

    // Another connection of the attached integration: refused the same way.
    const staging = await reader.querySignals(scope as never, incident as never, { source: 'cloudwatch', operation: 'read', connection: 'staging' });
    expect(staging).toMatchObject({ refused: true, reason: 'outside-room-scope' });
    expect(invoke).not.toHaveBeenCalled();

    // In scope, no connection named: read from the one connection the room attached.
    const ok = await reader.querySignals(scope as never, incident as never, { source: 'guardduty', operation: 'read' });
    expect('refused' in ok).toBe(false);
    expect(invoke).toHaveBeenCalledWith('guardduty', 'read', {}, { tenantId: 't', actorId: 'h-maya', connectionId: 'web-edge' }, 'inc-1', {
      agentInstanceId: 'mcp-grant:g2',
    });

    // Not connected at all still says so first, rather than suggesting to attach it.
    const unknown = await reader.querySignals(scope as never, incident as never, { source: 'datadog', operation: 'read' });
    expect(unknown).toEqual({ refused: true, reason: 'unknown-source' });
    const unknownConnection = await reader.querySignals(scope as never, incident as never, { source: 'cloudwatch', operation: 'read', connection: 'prod' });
    expect(unknownConnection).toEqual({ refused: true, reason: 'unknown-source' });
    expect(checkIncidentRead).not.toHaveBeenCalledWith(expect.anything(), 'inc-1', 'datadog', undefined, orgCatalog);
  });

  it('behavioural: openDecisions never quotes a gated finding in a participant\'s "doing" line', async () => {
    const T = (m: number) => new Date(Date.UTC(2026, 8, 4, 10, m, 0)).toISOString();
    const base = { humanActorId: 'h-dana', agentInstanceId: 'a-dana', displayName: 'Dana', kind: 'member' };
    const joined = { seq: 1, type: 'edge.participant.joined', occurredAt: T(1), payload: { ...base, at: T(1) } };
    const gated = { seq: 2, type: 'edge.finding', occurredAt: T(2), payload: { ...base, text: 'SECRET-KEY-IN-CONFIG at config.ts:12', gated: true, at: T(2) } };
    const events = [joined, gated];
    const incidents = { getTimeline: jest.fn(async () => events) };
    const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on', policy: undefined })) };
    const moduleRef = { get: jest.fn(() => ({ record: jest.fn(async () => ({ recorded: false })) })) };
    const reader = new IncidentReader({} as never, incidents as never, admission as never, {} as never, moduleRef as never, {} as never, {} as never);
    const scope = { sub: 'h-lee', displayName: 'Lee', kind: 'member', tenantId: 't', slug: 'acme', orgName: 'Acme', scopes: [], grantId: 'g1' };
    const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1' } };

    const view = await reader.openDecisions(scope as never, incident as never);
    expect(JSON.stringify(view)).not.toContain('SECRET-KEY-IN-CONFIG');

    // …and the author's own connector session still sees their own staged work
    const own = await reader.openDecisions({ ...scope, sub: 'h-dana' } as never, incident as never);
    expect(JSON.stringify(own)).toContain('SECRET-KEY-IN-CONFIG');
  });
});
