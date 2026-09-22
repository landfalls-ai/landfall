// signals.service.spec.ts — feature 079 T004/T005 (research R9, issue #1156):
// the signals routes' pre-tenant slug resolution must go through the SECURITY
// DEFINER resolver (`resolveTenantIdBySlug`), NOT a bare
// `organization.findUnique({ where: { slug } })`. The bare read is a PRE-TENANT
// query: under the least-privilege `landfall_app` role (FORCE RLS, no tenant
// GUC set yet) it matches zero rows, which made `GET /o/:slug/plugins` and the
// invoke route 404 on live `dev` for organizations that plainly exist.
import { NotFoundException } from '@nestjs/common';
import type { ConnectedPlugin } from '@landfall/signals';
import { SignalsController } from './signals.controller';
import { SignalsService, applyCatalogScope } from './signals.service';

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
describe('SignalsService.scopeFor / applyCatalogScope (20260921-101054 T041)', () => {
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const row = (seq: number, type: string, payload: Record<string, unknown>) => ({
    seq,
    type,
    actorType: 'human',
    actorId: 'h1',
    occurredAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
    payload,
  });
  const plugin = (source: string, connectionId?: string): ConnectedPlugin =>
    ({ source, operations: [], kinds: [], ...(connectionId ? { connectionId } : {}) }) as ConnectedPlugin;

  function build(timeline: Array<Record<string, unknown>>) {
    const incidents = { getTimelineByTenant: jest.fn().mockResolvedValue(timeline) };
    const service = new SignalsService({} as never, incidents as never, {} as never, {} as never);
    return { service, incidents };
  }

  it('reads only the two attachment types (the type push-down) and answers null for a room with nothing scoping', async () => {
    const { service, incidents } = build([row(0, 'incident.opened', { title: 'x' })]);
    await expect(service.scopeFor(TENANT_ID, 'inc-1')).resolves.toBeNull();
    expect(incidents.getTimelineByTenant).toHaveBeenCalledWith(TENANT_ID, 'inc-1', undefined, ['context.attached', 'context.detached']);
  });

  it('folds live source attachments into a set of source ids and keeps the live window', async () => {
    const { service } = build([
      row(1, 'context.attached', { kind: 'source', ref: { source: 'datadog', connection: 'default' }, label: 'Datadog' }),
      row(2, 'context.attached', { kind: 'source', ref: { source: 'loki' }, label: 'Loki' }),
      row(3, 'context.attached', { kind: 'source', ref: { source: 'aws' }, label: 'AWS' }),
      row(4, 'context.detached', { attachedSeq: 3 }),
      row(5, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w1' }),
      row(6, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:30:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w2' }),
      row(7, 'context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'web' }, label: 'acme/web' }),
    ]);
    const scope = await service.scopeFor(TENANT_ID, 'inc-1');
    expect(scope?.sources).toEqual(new Set(['datadog', 'loki']));
    expect(scope?.window).toEqual({ since: '2026-09-21T10:30:00.000Z', until: '2026-09-21T11:00:00.000Z' });
  });

  it('a repo-only or window-only room has a scope without sources, and the catalog stays whole', async () => {
    const { service } = build([
      row(1, 'context.attached', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'w' }),
    ]);
    const scope = await service.scopeFor(TENANT_ID, 'inc-1');
    expect(scope).toEqual({ window: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' } });
    const catalog = [plugin('aws'), plugin('datadog')];
    expect(applyCatalogScope(catalog, scope)).toBe(catalog);
    expect(applyCatalogScope(catalog, null)).toBe(catalog);
  });

  it('applyCatalogScope keeps every connection of an attached source and drops the rest', () => {
    const catalog = [plugin('aws', 'default'), plugin('aws', 'staging'), plugin('datadog'), plugin('loki')];
    expect(applyCatalogScope(catalog, { sources: new Set(['aws', 'loki']) }).map((p) => `${p.source}/${p.connectionId ?? '-'}`)).toEqual([
      'aws/default',
      'aws/staging',
      'loki/-',
    ]);
    // Scoped to a source the org no longer has connected: an empty catalog,
    // not a silent fallback to everything (the chip is still on the room).
    expect(applyCatalogScope(catalog, { sources: new Set(['gone']) })).toEqual([]);
  });
});

describe('SignalsController catalog routes under a room scope (20260921-101054 T041)', () => {
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const catalog = [
    { source: 'aws', operations: [], kinds: [] },
    { source: 'datadog', operations: [], kinds: [] },
  ] as unknown as ConnectedPlugin[];

  function build(scope: { sources?: Set<string> } | null) {
    const signals = {
      resolveTenant: jest.fn().mockResolvedValue({ tenantId: TENANT_ID, actorId: 'h1' }),
      resolveContext: jest.fn().mockResolvedValue({ ctx: { tenantId: TENANT_ID, actorId: 'h1' }, entity: { kind: 'unknown', id: 'inc-1' } }),
      listPlugins: jest.fn().mockResolvedValue(catalog),
      scopeFor: jest.fn().mockResolvedValue(scope),
      recordDenied: jest.fn(),
      appendDeniedTimelineEvent: jest.fn(),
    };
    const grants = { isLive: jest.fn(), revokeAllForIncident: jest.fn() };
    // `isIncidentOpen` reads the projected status column through `withTenant`.
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1), incident: { findUnique: jest.fn().mockResolvedValue({ status: 'investigating' }) } };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
    const controller = new SignalsController(signals as never, grants as never, prisma as never);
    const req = { user: { sub: 'h1' } } as never;
    return { controller, signals, req };
  }

  it('the incident-scoped catalog is filtered to the attached sources', async () => {
    const { controller, signals, req } = build({ sources: new Set(['datadog']) });
    await expect(controller.listIncidentPlugins('acme', 'inc-1', undefined, req)).resolves.toEqual([catalog[1]]);
    expect(signals.scopeFor).toHaveBeenCalledWith(TENANT_ID, 'inc-1');
  });

  it('with no scope the incident-scoped catalog is the whole catalog, still the bare array', async () => {
    const { controller, req } = build(null);
    await expect(controller.listIncidentPlugins('acme', 'inc-1', undefined, req)).resolves.toEqual(catalog);
  });

  it('the org-level catalog never consults the room scope', async () => {
    const { controller, signals, req } = build({ sources: new Set(['datadog']) });
    await expect(controller.listPlugins('acme', req)).resolves.toEqual({ plugins: catalog });
    expect(signals.scopeFor).not.toHaveBeenCalled();
  });
});
