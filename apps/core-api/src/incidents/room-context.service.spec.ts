// room-context.service.spec.ts — feature 20260921-101054 (T022): the sources
// read is a projection over rows other paths own; the fakes stand in for the
// timeline and the two RLS-scoped tables it counts.
import { NotFoundException } from '@nestjs/common';
import { RoomContextService, incidentService, repoRows } from './room-context.service';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

interface Fakes {
  timeline: Array<Record<string, unknown>>;
  citations: number;
  configs: Array<{ integrationId: string; connectionId: string; label: string | null; configured: boolean; nonSecrets: unknown; configuredAt: Date }>;
}

function makeService(f: Partial<Fakes> = {}) {
  const fakes: Fakes = { timeline: [], citations: 0, configs: [], ...f };
  const incidents = {
    resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getTimelineByTenant: jest.fn(async (_t: string, incidentId: string) => {
      if (incidentId === 'missing') throw new NotFoundException('Incident not found: missing');
      return fakes.timeline;
    }),
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    orgMemoryCitation: {
      count: jest.fn(async ({ where }: { where: { tenantId: string; citingIncidentId: string } }) => {
        expect(where.tenantId).toBe(TENANT_ID);
        return fakes.citations;
      }),
    },
    integrationConfig: {
      findMany: jest.fn(async ({ where }: { where: { integrationId: { not: string }; configured: boolean } }) =>
        fakes.configs
          .filter((c) => c.configured === where.configured && c.integrationId !== where.integrationId.not)
          .map(({ integrationId, connectionId, label }) => ({ integrationId, connectionId, label })),
      ),
      findFirst: jest.fn(async ({ where }: { where: { integrationId: string; configured: boolean } }) => {
        const row = fakes.configs.find((c) => c.integrationId === where.integrationId && c.configured === where.configured);
        return row ? { nonSecrets: row.nonSecrets } : null;
      }),
    },
  };
  // `withTenant` opens `prisma.$transaction(fn)` and hands `fn` the tx handle.
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  const svc = new RoomContextService(incidents as never, prisma as never);
  return { svc, incidents, prisma, tx };
}

const row = (seq: number, type: string, payload: Record<string, unknown>, actorId = 'h1') => ({
  seq,
  type,
  actorType: 'human' as const,
  actorId,
  occurredAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
  payload,
});

const config = (integrationId: string, extra: Partial<Fakes['configs'][number]> = {}): Fakes['configs'][number] => ({
  integrationId,
  connectionId: 'default',
  label: null,
  configured: true,
  nonSecrets: {},
  configuredAt: new Date(1_700_000_000_000),
  ...extra,
});

describe('RoomContextService.sources (feature 20260921-101054, T022)', () => {
  it('an empty room: no attachments, no memory, no integrations, no repos, listening by default', async () => {
    const { svc } = makeService({ timeline: [row(0, 'incident.opened', { title: 'x' })] });
    await expect(svc.sources('acme', 'inc-1')).resolves.toEqual({
      attachments: [],
      memoryInPlay: 0,
      integrations: [],
      repos: [],
      listening: true,
    });
  });

  it('folds live attachments and the newest listening state from the timeline', async () => {
    const { svc } = makeService({
      timeline: [
        row(0, 'incident.opened', { title: 'x' }),
        row(1, 'context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'web' }, label: 'acme/web', displayName: 'Ada' }),
        row(2, 'context.attached', { kind: 'window', ref: { since: 'a', until: 'b' }, label: 'w1' }),
        row(3, 'context.attached', { kind: 'window', ref: { since: 'c', until: 'd' }, label: 'w2' }),
        row(4, 'context.detached', { attachedSeq: 1 }),
        row(5, 'beacon.listening.changed', { listening: false }),
      ],
    });
    const out = await svc.sources('acme', 'inc-1');
    expect(out.attachments.map((a) => [a.seq, a.kind, a.label])).toEqual([[3, 'window', 'w2']]);
    expect(out.listening).toBe(false);
  });

  it('memoryInPlay is the tenant-scoped citation count for THIS incident', async () => {
    const { svc, tx, prisma } = makeService({ citations: 3 });
    const out = await svc.sources('acme', 'inc-7');
    expect(out.memoryInPlay).toBe(3);
    expect(tx.orgMemoryCitation.count).toHaveBeenCalledWith({ where: { tenantId: TENANT_ID, citingIncidentId: 'inc-7' } });
    // Every table read runs inside withTenant's transaction (RLS), never on the root client.
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('integrations are the configured connections, labelled, minus the internal egress marker and unconfigured drafts', async () => {
    const { svc } = makeService({
      configs: [
        config('aws', { label: 'AWS – production' }),
        config('aws', { connectionId: 'staging', label: '  ' }),
        config('datadog'),
        config('oncall-egress'),
        config('pagerduty', { configured: false }),
      ],
    });
    const out = await svc.sources('acme', 'inc-1');
    expect(out.integrations).toEqual([
      { source: 'aws', connection: 'default', label: 'AWS – production' },
      { source: 'aws', connection: 'staging', label: 'aws' },
      { source: 'datadog', connection: 'default', label: 'datadog' },
    ]);
  });

  it('repos are the GitHub repoMappings narrowed to the incident entity service', async () => {
    const mappings = [
      { service: 'web-edge', owner: 'acme', repo: 'web-edge', provenance: 'automatic', status: 'confirmed' },
      { service: 'checkout', owner: 'acme', repo: 'checkout-service', provenance: 'automatic', status: 'pending-confirmation' },
      { service: 'legacy', owner: 'acme', repo: 'legacy' },
    ];
    const { svc } = makeService({
      timeline: [row(0, 'incident.triggered', { title: 'CloudFront 5xx', entity: { kind: 'service', id: 'checkout' } }, 'system')],
      configs: [config('github', { nonSecrets: { installationId: '1', repoMappings: mappings } })],
    });
    const out = await svc.sources('acme', 'inc-1');
    expect(out.repos).toEqual([{ owner: 'acme', repo: 'checkout-service', service: 'checkout', status: 'pending-confirmation' }]);
  });

  it('with no service entity every mapping is listed; a legacy entry with no status reads confirmed', async () => {
    const mappings = [
      { service: 'web-edge', owner: 'acme', repo: 'web-edge', status: 'confirmed' },
      { service: 'legacy', owner: 'acme', repo: 'legacy' },
      { service: 'broken', owner: 42 },
    ];
    const { svc } = makeService({
      timeline: [row(0, 'incident.opened', { title: 'declared by hand' })],
      configs: [config('github', { nonSecrets: { repoMappings: mappings } })],
    });
    const out = await svc.sources('acme', 'inc-1');
    expect(out.repos).toEqual([
      { owner: 'acme', repo: 'web-edge', service: 'web-edge', status: 'confirmed' },
      { owner: 'acme', repo: 'legacy', service: 'legacy', status: 'confirmed' },
    ]);
  });

  it('an unknown incident 404s through the timeline read, exactly as GET events does', async () => {
    const { svc } = makeService();
    await expect(svc.sources('acme', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('incidentService / repoRows (pure helpers)', () => {
  it('reads only a service-kind entity off incident.triggered', () => {
    expect(incidentService([row(0, 'incident.triggered', { entity: { kind: 'service', id: 'api' } })])).toBe('api');
    expect(incidentService([row(0, 'incident.triggered', { entity: { kind: 'distribution', id: 'E1' } })])).toBeUndefined();
    expect(incidentService([row(0, 'incident.triggered', { entity: 'api' })])).toBeUndefined();
    expect(incidentService([row(0, 'incident.opened', {})])).toBeUndefined();
  });

  it('tolerates a non-array or malformed repoMappings value', () => {
    expect(repoRows(undefined, 'api')).toEqual([]);
    expect(repoRows('nope', undefined)).toEqual([]);
    expect(repoRows([null, 7, { service: 'api', owner: 'o', repo: '' }], undefined)).toEqual([]);
  });
});
