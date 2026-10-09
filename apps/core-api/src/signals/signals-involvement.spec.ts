// signals-involvement.spec.ts: specs/20261003-020000-k8s-cluster-agent (tasks S8, S10). The
// involvement rule on the signals service: a `kubernetes` source is listed and readable for
// an incident only on the clusters the incident involves, never outside an incident, and the
// rule is SEPARATE from the room's attached sources (senior design review M1): a room with
// an involved cluster still lists every other source it lists today, and a room whose people
// attached other sources still lists the involved cluster.
import type { ConnectedPlugin, TenantContext } from '@landfall/signals';
import type { LiveClusterInvolvement } from '@landfall/contracts';
import { SignalsService, applyInvolvement, checkInvolvedRead } from './signals.service';
import { SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import type { ClusterInvolvementPort } from '../cluster-agents/cluster-involvement.reader';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INC = '22222222-2222-4222-8222-222222222222';

const plugin = (source: string, connectionId: string): ConnectedPlugin =>
  ({ source, connectionId, kinds: ['changes'], operations: [{ operation: 'op', description: 'op', params: {}, kind: 'changes' }] }) as ConnectedPlugin;

const CATALOG: ConnectedPlugin[] = [
  plugin('cloudwatch', 'web-edge'),
  plugin('datadog', 'default'),
  plugin('kubernetes', 'prod-eu'),
  plugin('kubernetes', 'staging'),
];
const key = (p: ConnectedPlugin) => `${p.source}/${p.connectionId}`;

function involvementOf(...connections: string[]): ClusterInvolvementPort {
  return {
    involved: jest.fn(async () => new Map(connections.map((c): [string, LiveClusterInvolvement] => [`kubernetes/${c}`, { connectionId: c, integrationId: 'kubernetes', cluster: c, reason: 'person', seq: 1 }]))),
  };
}

function build(involvement: ClusterInvolvementPort | undefined, timeline: Array<Record<string, unknown>> = []) {
  const registry = {
    listFor: jest.fn().mockResolvedValue(CATALOG),
    sourceToIntegration: () => ({ ...SOURCE_TO_INTEGRATION, kubernetes: 'kubernetes' }),
    involvementGated: () => new Set(['kubernetes']),
    invoke: jest.fn(async (source: string, operation: string, params: Record<string, unknown>, ctx: TenantContext) => ({
      source,
      operation,
      params,
      fetchedAt: '2026-10-03T12:00:00.000Z',
      raw: { connectionId: ctx.connectionId ?? null },
    })),
    pluginFor: jest.fn(async (_ctx: TenantContext, source: string) => ({ plugin: { source } })),
  };
  const incidents = { getTimelineByTenant: jest.fn().mockResolvedValue(timeline) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new SignalsService(registry as never, incidents as never, {} as never, audit as never, involvement);
  return { service, registry, audit };
}

const attachAws = {
  seq: 1,
  type: 'context.attached',
  actorType: 'human',
  actorId: 'h1',
  occurredAt: '2026-10-03T11:00:00.000Z',
  payload: { kind: 'source', ref: { source: 'aws', connection: 'web-edge' }, label: 'AWS web-edge' },
};

describe('applyInvolvement / checkInvolvedRead (pure)', () => {
  it('keeps every other source and only the involved clusters', () => {
    expect(applyInvolvement(CATALOG, new Set(['kubernetes']), new Set(['kubernetes/prod-eu'])).map(key)).toEqual([
      'cloudwatch/web-edge',
      'datadog/default',
      'kubernetes/prod-eu',
    ]);
    // Outside an incident, no cluster at all; everything else as it was.
    expect(applyInvolvement(CATALOG, new Set(['kubernetes']), null).map(key)).toEqual(['cloudwatch/web-edge', 'datadog/default']);
  });

  it('a read names an involved cluster, or the only one, else is refused in words', () => {
    expect(checkInvolvedRead('kubernetes', 'prod-eu', new Set(['kubernetes/prod-eu']))).toEqual({ allowed: true, connectionId: 'prod-eu' });
    expect(checkInvolvedRead('kubernetes', undefined, new Set(['kubernetes/prod-eu']))).toEqual({ allowed: true, connectionId: 'prod-eu' });
    expect(checkInvolvedRead('kubernetes', 'staging', new Set(['kubernetes/prod-eu']))).toMatchObject({ allowed: false, code: 'cluster-not-involved' });
    expect(checkInvolvedRead('kubernetes', undefined, new Set())).toMatchObject({ allowed: false, code: 'cluster-not-involved' });
    expect(checkInvolvedRead('kubernetes', undefined, new Set(['kubernetes/a', 'kubernetes/b']))).toMatchObject({ allowed: false, code: 'ambiguous' });
    // specs/20261003-030000-mysql-signals: involvement is per integration; a cluster and a MySQL
    // agent with the same connection id are two different things.
    expect(checkInvolvedRead('mysql', 'orders', new Set(['kubernetes/orders']), 'mysql')).toMatchObject({ allowed: false, code: 'cluster-not-involved' });
    expect(checkInvolvedRead('mysql', undefined, new Set(['kubernetes/orders', 'mysql/orders']), 'mysql')).toEqual({ allowed: true, connectionId: 'orders' });
    expect(checkInvolvedRead('mysql', 'x', new Set(), 'mysql')).toMatchObject({ reason: expect.stringContaining('database') });
  });
});

describe('SignalsService: the involvement rule (S8)', () => {
  it('incidentCatalog regression (M1): an involved cluster joins, every other source stays', async () => {
    const { service } = build(involvementOf('prod-eu'));
    expect((await service.incidentCatalog(TENANT, INC)).map(key)).toEqual(['cloudwatch/web-edge', 'datadog/default', 'kubernetes/prod-eu']);
  });

  it('a room with nothing involved lists no cluster and everything else', async () => {
    const { service } = build(involvementOf());
    expect((await service.incidentCatalog(TENANT, INC)).map(key)).toEqual(['cloudwatch/web-edge', 'datadog/default']);
  });

  it('attached sources narrow the other sources exactly as before, and do not hide the involved cluster', async () => {
    const { service } = build(involvementOf('staging'), [attachAws]);
    expect((await service.incidentCatalog(TENANT, INC)).map(key)).toEqual(['cloudwatch/web-edge', 'kubernetes/staging']);
  });

  it('the organization listing (no incident) never shows a cluster; without a reader nothing is involved', async () => {
    const { service } = build(involvementOf('prod-eu'));
    expect((await service.listPlugins(TENANT)).map(key)).toEqual(['cloudwatch/web-edge', 'datadog/default']);
    const bare = build(undefined);
    expect((await bare.service.listPlugins(TENANT, INC)).map(key)).toEqual(['cloudwatch/web-edge', 'datadog/default']);
  });

  it('checkIncidentRead refuses an uninvolved cluster even in a room with sources attached, and lets the involved one through', async () => {
    const { service } = build(involvementOf('prod-eu'), [attachAws]);
    const ctx = { tenantId: TENANT, actorId: 'u' };
    await expect(service.checkIncidentRead(ctx, INC, 'kubernetes', 'staging')).resolves.toMatchObject({ allowed: false, code: 'cluster-not-involved' });
    await expect(service.checkIncidentRead(ctx, INC, 'kubernetes')).resolves.toEqual({ allowed: true, connectionId: 'prod-eu' });
    // A non-gated source still answers to the attachment scope.
    await expect(service.checkIncidentRead(ctx, INC, 'datadog')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
  });

  it('invoke refuses a cluster read for an uninvolved incident (audited) or no incident, and routes an involved one to its connection', async () => {
    const { service, registry, audit } = build(involvementOf('prod-eu'));
    const ctx = { tenantId: TENANT, actorId: 'u' };
    const refused = await service.invoke('kubernetes', 'k8s.events', {}, { ...ctx, connectionId: 'staging' }, INC);
    expect(refused).toMatchObject({ partial: true, error: expect.stringMatching(/^cluster-not-involved/) });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'denied', metadata: expect.objectContaining({ reason: 'cluster-not-involved' }) }));
    expect((await service.invoke('kubernetes', 'k8s.events', {}, ctx)).error).toMatch(/^cluster-not-involved/);
    expect(registry.invoke).not.toHaveBeenCalled();
    const allowed = await service.invoke('kubernetes', 'k8s.events', {}, ctx, INC);
    expect(allowed.raw).toEqual({ connectionId: 'prod-eu' });
    expect(registry.invoke).toHaveBeenCalledWith('kubernetes', 'k8s.events', {}, expect.objectContaining({ connectionId: 'prod-eu', incidentId: INC }));
    // Other sources are untouched by the rule.
    await service.invoke('datadog', 'q', {}, ctx, INC);
    expect(registry.invoke).toHaveBeenLastCalledWith('datadog', 'q', {}, expect.objectContaining({ incidentId: INC }));
  });
});
