// signals.service.spec.ts — feature 079 T004/T005 (research R9, issue #1156):
// the signals routes' pre-tenant slug resolution must go through the SECURITY
// DEFINER resolver (`resolveTenantIdBySlug`), NOT a bare
// `organization.findUnique({ where: { slug } })`. The bare read is a PRE-TENANT
// query: under the least-privilege `landfall_app` role (FORCE RLS, no tenant
// GUC set yet) it matches zero rows, which made `GET /o/:slug/plugins` and the
// invoke route 404 on live `dev` for organizations that plainly exist.
import { NotFoundException } from '@nestjs/common';
import type { ConnectedPlugin, TenantContext } from '@landfall/signals';
import { describeResolution, resolveConnection } from '@landfall/integrations';
import { McpIncidentReader } from '../mcp-gateway/incident-reader';
import { SignalsController } from './signals.controller';
import { SignalsService, applyCatalogScope, catalogServes, checkScopedRead } from './signals.service';
import { SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';

describe('SignalsService pre-tenant slug resolution (079 R9)', () => {
  const ORG_ID = '01980000-0000-7000-8000-000000000001';

  function build(queryRawResult: Array<{ id: string | null }>) {
    const prisma = {
      // resolveTenantIdBySlug's primary path — the SECURITY DEFINER function.
      $queryRaw: jest.fn().mockResolvedValue(queryRawResult),
      organization: {
        // Present so an accidental regression to the bare read is DETECTED
        // (called) rather than crashing the test with "not a function".
        findUnique: jest.fn().mockResolvedValue({ id: ORG_ID }),
      },
    };
    const service = new SignalsService(
      {} as never, // registry — untouched by tenant resolution
      {} as never, // incidents
      prisma as never,
      {} as never, // audit
    );
    return { service, prisma };
  }

  it('resolves the tenant through the SECURITY DEFINER resolver, never the bare organization read', async () => {
    const { service, prisma } = build([{ id: ORG_ID }]);
    await expect(service.resolveTenant('landfall', 'actor-1')).resolves.toEqual({
      tenantId: ORG_ID,
      actorId: 'actor-1',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    // The regression this guards against: the bare pre-tenant findUnique.
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it('still 404s an unknown slug (the resolver returning no id is an ordinary miss)', async () => {
    const { service } = build([{ id: null }]);
    await expect(service.resolveTenant('no-such-org', 'actor-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

// specs/20260921-101054-war-room-chat-context (T041, research R8, FR-024):
// the incident-scoped catalog narrows to the room's attached sources; the
// org-level catalog never does.
//
// An attachment names an INTEGRATION (`aws`: the composer's '+' > Source lists
// the organization's integration connections) while a catalog entry names a
// plugin SOURCE (`cloudwatch`, `guardduty`, ...). Every fixture below uses the
// real vocabulary on each side. A fixture that attached `'aws'` to a catalog of
// `'aws'` entries is what hid the bug where attaching "AWS web-edge" emptied
// every agent's catalog.
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const row = (seq: number, type: string, payload: Record<string, unknown>) => ({
  seq,
  type,
  actorType: 'human',
  actorId: 'h1',
  occurredAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
  payload,
});
const attachSource = (seq: number, ref: Record<string, string>, label: string) =>
  row(seq, 'context.attached', { kind: 'source', ref, label });
const plugin = (source: string, connectionId?: string, accountId?: string): ConnectedPlugin =>
  ({
    source,
    operations: [{ operation: 'read', description: 'read', params: {}, kind: 'metrics' }],
    kinds: ['metrics'],
    ...(connectionId ? { connectionId } : {}),
    ...(accountId ? { accountId } : {}),
  }) as ConnectedPlugin;
const key = (p: ConnectedPlugin) => `${p.source}/${p.connectionId ?? '-'}${p.accountId ? `/${p.accountId}` : ''}`;

// An organization with two AWS connections (web-edge is a management
// connection fanning out one member account), Datadog, Loki and Azure Monitor.
const CATALOG: ConnectedPlugin[] = [
  plugin('cloudwatch', 'web-edge'),
  plugin('cloudwatch', 'web-edge', '222233334444'),
  plugin('guardduty', 'web-edge'),
  plugin('securityhub', 'web-edge'),
  plugin('wafv2', 'web-edge'),
  plugin('cloudwatch', 'staging'),
  plugin('guardduty', 'staging'),
  plugin('securityhub', 'staging'),
  plugin('wafv2', 'staging'),
  plugin('datadog', 'default'),
  plugin('loki', 'default'),
  plugin('azure-monitor', 'default'),
];
const WEB_EDGE_AWS = [
  'cloudwatch/web-edge',
  'cloudwatch/web-edge/222233334444',
  'guardduty/web-edge',
  'securityhub/web-edge',
  'wafv2/web-edge',
];
const ALL_AWS = [...WEB_EDGE_AWS, 'cloudwatch/staging', 'guardduty/staging', 'securityhub/staging', 'wafv2/staging'];

/** What the credential resolver answers for a read against CATALOG: nothing
 * when it resolves, or its refusal in its own words (the real connection rules
 * and wording, `resolveConnection` + `describeResolution`). CATALOG has no
 * Sentry connection, so `sentry` is a source the organization never connected
 * and `foo` a source no factory serves. */
function resolverRefusal(source: string, connectionId: string | undefined): string | undefined {
  const integrationId = SOURCE_TO_INTEGRATION[source];
  if (!integrationId) return `unknown-source: no telemetry source "${source}"`;
  const candidates = CATALOG.filter((p) => p.source === source).map((p) => ({
    integrationId,
    connectionId: p.connectionId!,
    configured: true,
  }));
  const resolution = resolveConnection(integrationId, [...new Map(candidates.map((c) => [c.connectionId, c])).values()], connectionId);
  return resolution.status === 'ok' ? undefined : describeResolution(resolution);
}

/** The per-tenant registry's surface the scope reads: the listing, the
 * source→integration map of the factories it resolves with (the real one),
 * and the resolver-backed `pluginFor`/`invoke` (a refusal comes back in the
 * `partial` + `error` envelope `TenantPluginRegistry.invoke` gives it). */
function fakeRegistry(extra: Record<string, unknown> = {}) {
  return {
    listFor: jest.fn().mockResolvedValue(CATALOG),
    sourceToIntegration: jest.fn(() => ({ ...SOURCE_TO_INTEGRATION })),
    pluginFor: jest.fn(async (ctx: TenantContext, source: string) => {
      const refusal = resolverRefusal(source, ctx.connectionId);
      return refusal ? { reason: refusal } : { plugin: { source } };
    }),
    invoke: jest.fn(async (source: string, operation: string, params: Record<string, unknown>, ctx: TenantContext) => {
      const refusal = resolverRefusal(source, ctx.connectionId);
      return {
        source,
        operation,
        params,
        fetchedAt: '2026-09-28T10:00:00.000Z',
        ...(refusal ? { raw: undefined, partial: true, error: refusal } : { raw: { ok: true } }),
      };
    }),
    ...extra,
  };
}
const CTX: TenantContext = { tenantId: TENANT_ID, actorId: 'h1' };

function buildService(timeline: Array<Record<string, unknown>>, registry: Record<string, unknown> = fakeRegistry()) {
  const incidents = { getTimelineByTenant: jest.fn().mockResolvedValue(timeline) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new SignalsService(registry as never, incidents as never, {} as never, audit as never);
  return { service, incidents, registry, audit };
}

describe('SignalsService.scopeFor (20260921-101054 T041)', () => {
  it('reads only the two attachment types (the type push-down) and answers null for a room with nothing scoping', async () => {
    const { service, incidents } = buildService([row(0, 'incident.opened', { title: 'x' })]);
    await expect(service.scopeFor(TENANT_ID, 'inc-1')).resolves.toBeNull();
    expect(incidents.getTimelineByTenant).toHaveBeenCalledWith(TENANT_ID, 'inc-1', undefined, ['context.attached', 'context.detached']);
  });

  it('folds live source attachments into integration + connection with their labels, and keeps the live window', async () => {
    const { service } = buildService([
      attachSource(1, { source: 'datadog', connection: 'default' }, 'Datadog'),
      attachSource(2, { source: 'loki' }, 'Loki'),
      attachSource(3, { source: 'aws', connection: 'staging' }, 'AWS staging'),
      row(4, 'context.detached', { attachedSeq: 3 }),
      row(5, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w1' }),
      row(6, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:30:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w2' }),
      row(7, 'context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'web' }, label: 'acme/web' }),
    ]);
    const scope = await service.scopeFor(TENANT_ID, 'inc-1');
    expect(scope?.sources).toEqual([
      { integrationId: 'datadog', connectionId: 'default', label: 'Datadog' },
      { integrationId: 'loki', label: 'Loki' },
    ]);
    expect(scope?.window).toEqual({ since: '2026-09-21T10:30:00.000Z', until: '2026-09-21T11:00:00.000Z' });
  });

  it('an attached integration that serves no signal source (Slack, PagerDuty) does not narrow the catalog', async () => {
    const { service } = buildService([
      attachSource(1, { source: 'slack', connection: 'default' }, 'Slack'),
      attachSource(2, { source: 'pagerduty', connection: 'default' }, 'PagerDuty'),
    ]);
    await expect(service.scopeFor(TENANT_ID, 'inc-1')).resolves.toBeNull();
    await expect(service.incidentCatalog(TENANT_ID, 'inc-1')).resolves.toEqual(CATALOG);
  });

  it('a window-only room has a scope without sources, and the catalog stays whole', async () => {
    const { service } = buildService([
      row(1, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w' }),
    ]);
    const scope = await service.scopeFor(TENANT_ID, 'inc-1');
    expect(scope).toEqual({ window: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' } });
    expect(applyCatalogScope(CATALOG, scope)).toBe(CATALOG);
  });
});

describe('SignalsService.incidentCatalog: the room scope by integration (20260921-101054 T041)', () => {
  it('attaching one AWS connection among two leaves exactly that connection\'s AWS entries, member account included', async () => {
    const { service } = buildService([attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')]);
    const scoped = await service.incidentCatalog(TENANT_ID, 'inc-1');
    expect(scoped.map(key)).toEqual(WEB_EDGE_AWS);
  });

  it('attaching an integration without naming a connection keeps every connection of every source it serves', async () => {
    const { service } = buildService([attachSource(1, { source: 'aws' }, 'AWS')]);
    expect((await service.incidentCatalog(TENANT_ID, 'inc-1')).map(key)).toEqual(ALL_AWS);
  });

  it('a non-AWS source keeps only its own entries, including one whose source id differs from its integration id', async () => {
    const datadog = buildService([attachSource(1, { source: 'datadog', connection: 'default' }, 'Datadog')]);
    expect((await datadog.service.incidentCatalog(TENANT_ID, 'inc-1')).map(key)).toEqual(['datadog/default']);

    // `azure-monitor` reads through the `azure` integration, like `cloudwatch` through `aws`.
    const azure = buildService([
      attachSource(1, { source: 'azure', connection: 'default' }, 'Azure'),
      attachSource(2, { source: 'loki', connection: 'default' }, 'Loki'),
    ]);
    expect((await azure.service.incidentCatalog(TENANT_ID, 'inc-1')).map(key)).toEqual(['loki/default', 'azure-monitor/default']);
  });

  it('with nothing attached the catalog is the whole catalog, unchanged', async () => {
    const { service } = buildService([row(0, 'incident.opened', { title: 'x' })]);
    await expect(service.incidentCatalog(TENANT_ID, 'inc-1')).resolves.toBe(CATALOG);
  });

  it('an attached connection the organization has since removed leaves nothing for it, not everything', async () => {
    // The chip is still on the room, so a silent fallback to the whole catalog would misstate the scope.
    const { service } = buildService([attachSource(1, { source: 'aws', connection: 'gone' }, 'AWS old')]);
    await expect(service.incidentCatalog(TENANT_ID, 'inc-1')).resolves.toEqual([]);
  });

  it('a plain registry without its own factory map answers from the shipped factories', async () => {
    const registry = fakeRegistry();
    delete (registry as Partial<typeof registry>).sourceToIntegration;
    const { service } = buildService([attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')], registry);
    expect((await service.incidentCatalog(TENANT_ID, 'inc-1')).map(key)).toEqual(WEB_EDGE_AWS);
  });

  it('applyCatalogScope on its own uses the shipped factories\' map by default', () => {
    const scope = { sources: [{ integrationId: 'aws', connectionId: 'staging', label: 'AWS staging' }, { integrationId: 'loki', label: 'Loki' }] };
    expect(applyCatalogScope(CATALOG, scope).map(key)).toEqual([
      'cloudwatch/staging',
      'guardduty/staging',
      'securityhub/staging',
      'wafv2/staging',
      'loki/default',
    ]);
    expect(applyCatalogScope(CATALOG, null)).toBe(CATALOG);
  });
});

describe('checkScopedRead: a read is in scope exactly when its catalog entry is (20260921-101054 T041)', () => {
  const webEdge = { integrationId: 'aws', connectionId: 'web-edge', label: 'AWS web-edge' };
  const staging = { integrationId: 'aws', connectionId: 'staging', label: 'AWS staging' };
  const loki = { integrationId: 'loki', label: 'Loki' };

  it('an unscoped room reads anything, with the caller\'s own connection', () => {
    expect(checkScopedRead(null, 'datadog', undefined)).toEqual({ allowed: true });
    expect(checkScopedRead(null, 'cloudwatch', 'staging')).toEqual({ allowed: true, connectionId: 'staging' });
  });

  it('a connected source the room did not attach is refused, in words that name what is attached', () => {
    const read = checkScopedRead({ sources: [webEdge, loki] }, 'datadog', 'default');
    expect(read).toEqual({ allowed: false, code: 'outside-room-scope', reason: expect.any(String) });
    const reason = (read as { reason: string }).reason;
    expect(reason).toBe(
      'outside-room-scope: datadog is not one of the sources attached to this room (AWS web-edge and Loki). ' +
        'get_signal_catalog lists only those. Query one of them, or ask someone in the room to attach datadog if you need it.',
    );
    expect(reason).not.toMatch(/—/);
  });

  it('every source of an attached integration is in scope, and the one attached connection is read when none is named', () => {
    expect(checkScopedRead({ sources: [webEdge] }, 'guardduty', undefined)).toEqual({ allowed: true, connectionId: 'web-edge' });
    expect(checkScopedRead({ sources: [webEdge] }, 'wafv2', 'web-edge')).toEqual({ allowed: true, connectionId: 'web-edge' });
  });

  it('another connection of an attached integration is refused and named', () => {
    const read = checkScopedRead({ sources: [webEdge, loki] }, 'cloudwatch', 'staging');
    expect(read).toMatchObject({ allowed: false, code: 'outside-room-scope' });
    expect((read as { reason: string }).reason).toBe(
      'outside-room-scope: the staging connection is not attached to this room. For cloudwatch the room attached AWS web-edge, ' +
        'and get_signal_catalog lists only that. Query it, or ask someone in the room to attach staging if you need it.',
    );
    const several = checkScopedRead({ sources: [webEdge, staging] }, 'cloudwatch', 'prod');
    expect((several as { reason: string }).reason).toBe(
      'outside-room-scope: the prod connection is not attached to this room. For cloudwatch the room attached AWS web-edge and AWS staging, ' +
        'and get_signal_catalog lists only those. Query one of them, or ask someone in the room to attach prod if you need it.',
    );
  });

  it('an integration attached without a connection allows any of its connections, named or not', () => {
    const aws = { integrationId: 'aws', label: 'AWS' };
    expect(checkScopedRead({ sources: [aws] }, 'cloudwatch', 'staging')).toEqual({ allowed: true, connectionId: 'staging' });
    expect(checkScopedRead({ sources: [aws] }, 'securityhub', undefined)).toEqual({ allowed: true });
    expect(checkScopedRead({ sources: [loki] }, 'loki', 'default')).toEqual({ allowed: true, connectionId: 'default' });
  });

  it('two attached connections of one integration and none named asks for one of the attached two', () => {
    const read = checkScopedRead({ sources: [webEdge, staging] }, 'cloudwatch', undefined);
    expect(read).toEqual({
      allowed: false,
      code: 'ambiguous',
      reason:
        'ambiguous: this room attached more than one connection for cloudwatch (AWS web-edge and AWS staging). ' +
        'Name one as the connection: web-edge or staging.',
    });
  });

  it('SignalsService.checkIncidentRead reads the room\'s own attachments through the registry\'s map', async () => {
    const { service, registry } = buildService([attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')]);
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'guardduty')).resolves.toEqual({ allowed: true, connectionId: 'web-edge' });
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'loki', 'default')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
    expect(registry.sourceToIntegration).toHaveBeenCalled();
  });
});

describe('SignalsService.checkIncidentRead refuses on scope grounds only what is connected (20260921-101054 T041)', () => {
  // The room attached "AWS web-edge". Nobody can attach a source the
  // organization never connected (`RoomContextService` answers 400 `unknown
  // source`), so a scope refusal, which tells the agent to ask for one, is
  // only right for a source that is connected.
  const WEB_EDGE_ROOM = [attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')];

  it('catalogServes: whether the catalog lists the source, on the named connection when one is named', () => {
    expect(catalogServes(CATALOG, 'guardduty', undefined)).toBe(true);
    expect(catalogServes(CATALOG, 'cloudwatch', 'staging')).toBe(true);
    expect(catalogServes(CATALOG, 'cloudwatch', 'prod')).toBe(false);
    expect(catalogServes(CATALOG, 'sentry', undefined)).toBe(false);
    expect(catalogServes(CATALOG, 'foo', undefined)).toBe(false);
    expect(catalogServes([], 'loki', undefined)).toBe(false);
  });

  it('a source never connected, a made-up one, or a connection the organization does not have is let through on the caller\'s own connection', async () => {
    const { service } = buildService(WEB_EDGE_ROOM);
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'sentry')).resolves.toEqual({ allowed: true });
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'foo')).resolves.toEqual({ allowed: true });
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'cloudwatch', 'prod')).resolves.toEqual({ allowed: true, connectionId: 'prod' });
  });

  it('a connected source or connection outside the scope is still refused', async () => {
    const { service } = buildService(WEB_EDGE_ROOM);
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'datadog')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'cloudwatch', 'staging')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
  });

  it('a connection the resolver already serves but the cached listing does not show yet keeps the scope refusal', async () => {
    // Connected on another instance within the listing's minute: letting the
    // read through would read a source the room did not attach.
    const registry = fakeRegistry({ pluginFor: jest.fn(async () => ({ plugin: { source: 'sentry' } })) });
    const { service } = buildService(WEB_EDGE_ROOM, registry);
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'sentry')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
    // The incident rides the context (demo sandbox, R2): a room with its own scoped connection resolves through it.
    expect(registry.pluginFor).toHaveBeenCalledWith({ tenantId: TENANT_ID, actorId: 'h1', incidentId: 'inc-1' }, 'sentry');
  });

  it('when it cannot be told whether the source is connected, the scope refusal stands', async () => {
    const registry = fakeRegistry({ listFor: jest.fn().mockRejectedValue(new Error('secrets backend unavailable')) });
    const { service } = buildService(WEB_EDGE_ROOM, registry);
    await expect(service.checkIncidentRead(CTX, 'inc-1', 'sentry')).resolves.toMatchObject({ allowed: false, code: 'outside-room-scope' });
    expect(registry.pluginFor).not.toHaveBeenCalled();
  });

  it('only a refusal lists the catalog, and a caller that already holds the catalog is not listed for again', async () => {
    const scoped = buildService(WEB_EDGE_ROOM);
    const unscoped = buildService([]);
    await scoped.service.checkIncidentRead(CTX, 'inc-1', 'guardduty');
    await unscoped.service.checkIncidentRead(CTX, 'inc-1', 'sentry');
    await expect(scoped.service.checkIncidentRead(CTX, 'inc-1', 'loki', 'default', CATALOG)).resolves.toMatchObject({ code: 'outside-room-scope' });
    await expect(scoped.service.checkIncidentRead(CTX, 'inc-1', 'sentry', undefined, CATALOG)).resolves.toEqual({ allowed: true });
    expect(scoped.registry.listFor).not.toHaveBeenCalled();
    expect(unscoped.registry.listFor).not.toHaveBeenCalled();
  });
});

/** The controller over a real `SignalsService` (fake registry, fake timeline), open incident, member caller. */
function buildController(timeline: Array<Record<string, unknown>>, registry: Record<string, unknown> = fakeRegistry()) {
  const built = buildService(timeline, registry);
  jest
    .spyOn(built.service, 'resolveContext')
    .mockResolvedValue({ ctx: { tenantId: TENANT_ID, actorId: 'h1' }, entity: { kind: 'unknown', id: 'inc-1' } });
  jest.spyOn(built.service, 'resolveTenant').mockResolvedValue({ tenantId: TENANT_ID, actorId: 'h1' });
  const appendDenied = jest.spyOn(built.service, 'appendDeniedTimelineEvent').mockResolvedValue(undefined);
  const grants = { isLive: jest.fn(), revokeAllForIncident: jest.fn() };
  // `isIncidentOpen` reads the projected status column through `withTenant`.
  const tx = { $executeRaw: jest.fn().mockResolvedValue(1), incident: { findUnique: jest.fn().mockResolvedValue({ status: 'investigating' }) } };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const controller = new SignalsController(built.service, grants as never, prisma as never);
  const req = { user: { sub: 'h1' } } as never;
  return { ...built, controller, req, appendDenied };
}

describe('SignalsController catalog and invoke routes under a room scope (20260921-101054 T041)', () => {
  const build = (timeline: Array<Record<string, unknown>>) => buildController(timeline);
  const WEB_EDGE_ROOM = [attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')];

  it('the incident-scoped catalog is the attached connection\'s entries, not an empty array', async () => {
    const { controller, req } = build(WEB_EDGE_ROOM);
    const listed = await controller.listIncidentPlugins('acme', 'inc-1', undefined, req);
    expect(listed.map(key)).toEqual(WEB_EDGE_AWS);
  });

  it('with no scope the incident-scoped catalog is the whole catalog, still the bare array', async () => {
    const { controller, req } = build([]);
    await expect(controller.listIncidentPlugins('acme', 'inc-1', undefined, req)).resolves.toEqual(CATALOG);
  });

  it('the org-level catalog never consults the room scope', async () => {
    const { controller, incidents, req } = build(WEB_EDGE_ROOM);
    await expect(controller.listPlugins('acme', req)).resolves.toEqual({ plugins: CATALOG });
    expect(incidents.getTimelineByTenant).not.toHaveBeenCalled();
  });

  it('an in-scope read goes through, pinned to the attached connection when the caller named none', async () => {
    const { controller, registry, req } = build(WEB_EDGE_ROOM);
    const result = await controller.invoke('acme', 'inc-1', 'guardduty', { operation: 'listFindings' }, req);
    expect(result.partial).toBeUndefined();
    expect(registry.invoke).toHaveBeenCalledWith('guardduty', 'listFindings', {}, { tenantId: TENANT_ID, actorId: 'h1', connectionId: 'web-edge', incidentId: 'inc-1' });
  });

  it('a read outside the room\'s scope is refused before the provider, in words, and audited as a denial', async () => {
    const { controller, registry, audit, appendDenied, req } = build([
      ...WEB_EDGE_ROOM,
      attachSource(2, { source: 'loki', connection: 'default' }, 'Loki'),
    ]);
    const result = await controller.invoke('acme', 'inc-1', 'datadog', { operation: 'queryMetrics', params: { query: 'avg:cpu' } }, req);
    expect(result).toMatchObject({ source: 'datadog', operation: 'queryMetrics', params: { query: 'avg:cpu' }, partial: true, raw: undefined });
    expect(result.error).toMatch(/^outside-room-scope: datadog is not one of the sources attached to this room \(AWS web-edge and Loki\)\./);
    expect(registry.invoke).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'signal.invoke',
        outcome: 'denied',
        targetId: 'datadog:queryMetrics',
        metadata: expect.objectContaining({ reason: 'outside-room-scope', incidentId: 'inc-1' }),
      }),
    );
    // The agent's own wrong turn, not something the room acts on.
    expect(appendDenied).not.toHaveBeenCalled();
  });

  it('another connection of the attached integration is refused the same way', async () => {
    const { controller, registry, req } = build(WEB_EDGE_ROOM);
    const result = await controller.invoke('acme', 'inc-1', 'cloudwatch', { operation: 'getMetricData', connectionId: 'staging' }, req);
    expect(result.partial).toBe(true);
    expect(result.error).toMatch(/^outside-room-scope: the staging connection is not attached to this room\./);
    expect(registry.invoke).not.toHaveBeenCalled();
  });

  it('a source the organization never connected is answered by the resolver, exactly as in a room with nothing attached', async () => {
    // The room attached "AWS web-edge"; the organization has no Sentry
    // connection, and no source is called foo. Nobody could attach either, so
    // the answer must not say to.
    const scoped = build(WEB_EDGE_ROOM);
    const unscoped = build([]);
    const cases: Array<[string, { operation: string; params?: Record<string, unknown>; connectionId?: string }, RegExp]> = [
      ['sentry', { operation: 'listIssues', params: { query: 'is:unresolved' } }, /^not-configured: no "sentry" connection is configured for this organization$/],
      ['foo', { operation: 'read' }, /^unknown-source: no telemetry source "foo"$/],
      ['cloudwatch', { operation: 'getMetricData', connectionId: 'prod' }, /^unknown-connection: no "aws" connection "prod" exists for this organization$/],
    ];
    for (const [source, body, error] of cases) {
      const result = await scoped.controller.invoke('acme', 'inc-1', source, body, scoped.req);
      expect(result).toMatchObject({ source, operation: body.operation, partial: true, raw: undefined });
      expect(result.error).toMatch(error);
      expect(result.error).not.toMatch(/outside-room-scope|attach/);
      expect(result).toEqual(await unscoped.controller.invoke('acme', 'inc-1', source, body, unscoped.req));
    }
    // The read reached the resolver on the caller's own connection, as it does unscoped.
    expect(scoped.registry.invoke).toHaveBeenCalledWith('cloudwatch', 'getMetricData', {}, { tenantId: TENANT_ID, actorId: 'h1', connectionId: 'prod', incidentId: 'inc-1' });
    expect((scoped.registry.invoke as jest.Mock).mock.calls).toEqual((unscoped.registry.invoke as jest.Mock).mock.calls);
    // Audited as the ordinary degraded read it is in any room, never as a scope denial.
    expect(scoped.audit.record).toHaveBeenCalledTimes(3);
    for (const [entry] of scoped.audit.record.mock.calls as Array<[{ outcome: string; metadata: Record<string, unknown> }]>) {
      expect(entry.outcome).toBe('allowed');
      expect(entry.metadata).toMatchObject({ partial: true });
      expect(entry.metadata['reason']).toBeUndefined();
    }
    expect(scoped.appendDenied).not.toHaveBeenCalled();
  });

  it('an unscoped room reads as before, the caller\'s connection and member account passed through', async () => {
    const { controller, registry, req } = build([]);
    await controller.invoke('acme', 'inc-1', 'cloudwatch', { operation: 'getMetricData', connectionId: 'staging', accountId: '222233334444' }, req);
    expect(registry.invoke).toHaveBeenCalledWith('cloudwatch', 'getMetricData', {}, {
      tenantId: TENANT_ID,
      actorId: 'h1',
      connectionId: 'staging',
      accountId: '222233334444',
      incidentId: 'inc-1',
    });
  });
});

describe('the Edge/CLI invoke route and the hosted connector answer the same read the same way (20260921-101054 T041)', () => {
  it('both say "not connected" for a source the organization never connected, and refuse a connected one outside the scope in the same words', async () => {
    const room = [attachSource(1, { source: 'aws', connection: 'web-edge' }, 'AWS web-edge')];
    const { controller, req, service, registry } = buildController(room);
    const reader = new McpIncidentReader({} as never, {} as never, {} as never, {} as never, {} as never, service, {} as never);
    const scope = { sub: 'h1', displayName: 'Dana', kind: 'member', tenantId: TENANT_ID, slug: 'acme', orgName: 'Acme', scopes: ['mcp:read'], grantId: 'g1', incidentScope: { incidentId: 'inc-1' } };
    const incident = { incidentId: 'inc-1', ref: { displayId: 'Acme 1' } };

    // Never connected: neither points the agent at an attachment.
    const edge = await controller.invoke('acme', 'inc-1', 'sentry', { operation: 'read' }, req);
    const hosted = await reader.querySignals(scope as never, incident as never, { source: 'sentry', operation: 'read' });
    expect(edge.error).toMatch(/^not-configured:/);
    expect(hosted).toEqual({ refused: true, reason: 'unknown-source' });

    // Connected, outside the scope: the same refusal, word for word.
    const edgeLoki = await controller.invoke('acme', 'inc-1', 'loki', { operation: 'read', connectionId: 'default' }, req);
    const hostedLoki = await reader.querySignals(scope as never, incident as never, { source: 'loki', operation: 'read', connection: 'default' });
    expect(edgeLoki.error).toMatch(/^outside-room-scope: loki is not one of the sources attached to this room \(AWS web-edge\)\./);
    expect(hostedLoki).toEqual({ refused: true, reason: 'outside-room-scope', detail: edgeLoki.error });

    // Neither refused read reached a provider; only the Edge route's unconnected read reached the resolver.
    expect(registry.invoke).toHaveBeenCalledTimes(1);
    expect(registry.invoke).toHaveBeenCalledWith('sentry', 'read', {}, { tenantId: TENANT_ID, actorId: 'h1', incidentId: 'inc-1' });
  });
});
