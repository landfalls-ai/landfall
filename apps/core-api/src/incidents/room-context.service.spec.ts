// room-context.service.spec.ts — feature 20260921-101054 (T022): the sources
// read is a projection over rows other paths own; the fakes stand in for the
// timeline and the two RLS-scoped tables it counts.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { RoomContextService, incidentService, repoRows, type AttachContextBody } from './room-context.service';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ELEMENT_ID = '22222222-2222-4222-8222-222222222222';
const PAST_ID = '33333333-3333-4333-8333-333333333333';

interface Fakes {
  timeline: Array<Record<string, unknown>>;
  citations: number;
  configs: Array<{ integrationId: string; connectionId: string; label: string | null; configured: boolean; nonSecrets: unknown; configuredAt: Date }>;
  /** `architecture_elements` rows of the tenant (T038 component refs). */
  elements: Array<{ id: string; title: string; status: string }>;
  /** `incidents` rows of the tenant by id (T038 past_incident refs). */
  incidentsById: Record<string, { number: number; title: string | null }>;
  /** How many appends answer 409 before one lands (T038 retry). */
  conflictsBeforeAppend: number;
}

function makeService(f: Partial<Fakes> = {}) {
  const fakes: Fakes = { timeline: [], citations: 0, configs: [], elements: [], incidentsById: {}, conflictsBeforeAppend: 0, ...f };
  let conflictsLeft = fakes.conflictsBeforeAppend;
  const incidents = {
    resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getTimelineByTenant: jest.fn(async (_t: string, incidentId: string) => {
      if (incidentId === 'missing') throw new NotFoundException('Incident not found: missing');
      return fakes.timeline;
    }),
    appendEvent: jest.fn(async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => {
      if (conflictsLeft > 0) {
        conflictsLeft -= 1;
        fakes.timeline.push(row(dto.expectedSeq, 'chat.message', { text: 'raced in' }, 'someone-else'));
        throw new ConflictException('expectedSeq stale, retry');
      }
      const appended = { ...row(dto.expectedSeq, dto.type, { ...dto.payload, displayName: 'Ada' }, actor) };
      fakes.timeline.push(appended);
      return appended;
    }),
    getDisplayId: jest.fn(async (_slug: string, incidentId: string) => {
      const hit = fakes.incidentsById[incidentId];
      if (!hit) throw new NotFoundException(`Incident not found: ${incidentId}`);
      return `Acme ${hit.number}`;
    }),
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    architectureElement: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; tenantId: string; status: { not: string } } }) => {
        expect(where.tenantId).toBe(TENANT_ID);
        const hit = fakes.elements.find((e) => e.id === where.id && e.status !== where.status.not);
        return hit ? { title: hit.title } : null;
      }),
    },
    incident: {
      // `findFirst` with the tenant in the predicate, and the fake asserts it:
      // a past-incident attach used to read by id alone and leaned entirely on
      // RLS, which let another organization's incident through (integration
      // spec `refuses a past incident that belongs to another tenant`).
      findFirst: jest.fn(async ({ where }: { where: { id: string; tenantId: string } }) => {
        expect(where.tenantId).toBe(TENANT_ID);
        const hit = fakes.incidentsById[where.id];
        return hit ? { title: hit.title } : null;
      }),
    },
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

describe('RoomContextService.attach / detach (feature 20260921-101054, T038)', () => {
  const GITHUB = config('github', {
    nonSecrets: {
      installationId: '1',
      repoMappings: [
        { service: 'checkout', owner: 'Acme', repo: 'checkout-service', status: 'confirmed' },
        { service: 'web', owner: 'acme', repo: 'web', status: 'pending-confirmation' },
      ],
    },
  });
  const opened = () => [row(0, 'incident.opened', { title: 'CloudFront 5xx' })];

  async function attach(fakes: Partial<Fakes>, body: AttachContextBody) {
    const { svc, incidents } = makeService(fakes);
    const appended = await svc.attach('acme', 'inc-1', 'h1', body);
    return { appended, incidents };
  }

  it('repo: accepted when it appears in the GitHub repoMappings (case-insensitive), labelled owner/repo as mapped', async () => {
    const { appended, incidents } = await attach({ timeline: opened(), configs: [GITHUB] }, { kind: 'repo', ref: { owner: 'acme', repo: 'Checkout-Service' } });
    expect(incidents.appendEvent).toHaveBeenCalledWith(
      'acme',
      'inc-1',
      { type: 'context.attached', expectedSeq: 1, payload: { kind: 'repo', ref: { owner: 'acme', repo: 'Checkout-Service' }, label: 'Acme/checkout-service' } },
      'h1',
    );
    expect(appended).toMatchObject({ seq: 1, type: 'context.attached', actorId: 'h1', payload: { displayName: 'Ada' } });
  });

  it('repo: 400 unknown repository when no mapping names it (and with no GitHub connection at all)', async () => {
    await expect(attach({ timeline: opened(), configs: [GITHUB] }, { kind: 'repo', ref: { owner: 'acme', repo: 'billing' } })).rejects.toThrow(
      new BadRequestException('unknown repository: acme/billing'),
    );
    await expect(attach({ timeline: opened() }, { kind: 'repo', ref: { owner: 'acme', repo: 'web' } })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('component: accepted for a live element of the tenant, labelled with its title', async () => {
    const { incidents } = await attach(
      { timeline: opened(), elements: [{ id: ELEMENT_ID, title: 'Checkout API', status: 'active' }] },
      { kind: 'component', ref: { elementId: ELEMENT_ID } },
    );
    expect(incidents.appendEvent.mock.calls[0][2].payload).toEqual({ kind: 'component', ref: { elementId: ELEMENT_ID }, label: 'Checkout API' });
  });

  it('component: 400 unknown component for a deleted element, an unknown id, or a non-uuid (never sent to Postgres)', async () => {
    const deleted = [{ id: ELEMENT_ID, title: 'Old', status: 'deleted' }];
    await expect(attach({ timeline: opened(), elements: deleted }, { kind: 'component', ref: { elementId: ELEMENT_ID } })).rejects.toThrow(
      new BadRequestException(`unknown component: ${ELEMENT_ID}`),
    );
    const { svc, tx } = makeService({ timeline: opened() });
    await expect(svc.attach('acme', 'inc-1', 'h1', { kind: 'component', ref: { elementId: 'not-a-uuid' } })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.architectureElement.findFirst).not.toHaveBeenCalled();
  });

  it('source: accepted for a configured integration, optionally pinned to one connection, labelled with the connection label', async () => {
    const configs = [config('aws', { label: 'AWS prod' }), config('aws', { connectionId: 'staging' }), config('datadog')];
    const { incidents } = await attach({ timeline: opened(), configs }, { kind: 'source', ref: { source: 'aws', connection: 'staging' } });
    expect(incidents.appendEvent.mock.calls[0][2].payload).toEqual({ kind: 'source', ref: { source: 'aws', connection: 'staging' }, label: 'aws' });
    const any = await attach({ timeline: opened(), configs }, { kind: 'source', ref: { source: 'aws' } });
    expect(any.incidents.appendEvent.mock.calls[0][2].payload).toMatchObject({ label: 'AWS prod' });
  });

  it('source: 400 unknown source for an unconfigured provider, the egress marker, or a connection the provider does not have', async () => {
    const configs = [config('aws'), config('oncall-egress'), config('pagerduty', { configured: false })];
    await expect(attach({ timeline: opened(), configs }, { kind: 'source', ref: { source: 'pagerduty' } })).rejects.toThrow(
      new BadRequestException('unknown source: pagerduty'),
    );
    await expect(attach({ timeline: opened(), configs }, { kind: 'source', ref: { source: 'oncall-egress' } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(attach({ timeline: opened(), configs }, { kind: 'source', ref: { source: 'aws', connection: 'nope' } })).rejects.toThrow(
      new BadRequestException('unknown source: aws/nope'),
    );
  });

  it('window: accepted when since < until, labelled "since to until"; a client label is kept as sent', async () => {
    const ref = { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' };
    const { incidents } = await attach({ timeline: opened() }, { kind: 'window', ref });
    expect(incidents.appendEvent.mock.calls[0][2].payload).toEqual({ kind: 'window', ref, label: `${ref.since} to ${ref.until}` });
    const named = await attach({ timeline: opened() }, { kind: 'window', ref, label: '  the spike  ' });
    expect(named.incidents.appendEvent.mock.calls[0][2].payload).toMatchObject({ label: 'the spike' });
  });

  it('window: 400 when since is not before until, or either end does not parse', async () => {
    const at = '2026-09-21T10:00:00.000Z';
    await expect(attach({ timeline: opened() }, { kind: 'window', ref: { since: at, until: at } })).rejects.toThrow(
      new BadRequestException('window must have since before until'),
    );
    await expect(attach({ timeline: opened() }, { kind: 'window', ref: { since: '2026-09-21T11:00:00.000Z', until: at } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(attach({ timeline: opened() }, { kind: 'window', ref: { since: 'yesterday', until: at } })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('artifact: accepted for an artifact.shared row of THIS incident, labelled with its filename', async () => {
    const timeline = [...opened(), row(1, 'artifact.shared', { artifactId: 'art-1', filename: 'trace.har' })];
    const { incidents } = await attach({ timeline }, { kind: 'artifact', ref: { artifactId: 'art-1' } });
    expect(incidents.appendEvent.mock.calls[0][2]).toMatchObject({ expectedSeq: 2, payload: { kind: 'artifact', ref: { artifactId: 'art-1' }, label: 'trace.har' } });
  });

  it('artifact: 400 unknown artifact when no artifact.shared row on this incident carries the id', async () => {
    const timeline = [...opened(), row(1, 'artifact.shared', { artifactId: 'art-1', filename: 'trace.har' })];
    await expect(attach({ timeline }, { kind: 'artifact', ref: { artifactId: 'art-2' } })).rejects.toThrow(new BadRequestException('unknown artifact: art-2'));
  });

  it('refuses a second attach of something already live, but a new window still replaces the old', async () => {
    // Found while screenshotting the room: attaching the same source twice
    // left two identical chips in the strip and in every later brief.
    const live = [
      ...opened(),
      row(1, 'context.attached', { kind: 'source', ref: { source: 'aws', connection: 'default' }, label: 'AWS' }),
      row(2, 'context.attached', { kind: 'window', ref: { since: '2026-09-19T17:00:00Z', until: '2026-09-19T19:00:00Z' }, label: 'the deploy window' }),
    ];
    await expect(
      attach({ timeline: live, configs: [config('aws')] }, { kind: 'source', ref: { source: 'aws', connection: 'default' } } as AttachContextBody),
    ).rejects.toThrow(/already attached/i);
    // A DIFFERENT window is still allowed: the projection lets the newer one
    // replace the older, so this is a move, not a duplicate.
    const { appended } = await attach(
      { timeline: live, configs: [config('aws')] },
      { kind: 'window', ref: { since: '2026-09-19T20:00:00Z', until: '2026-09-19T21:00:00Z' } } as AttachContextBody,
    );
    expect(appended.type).toBe('context.attached');
  });

  it('past_incident: accepted for an incident of the tenant, labelled with its display id and title', async () => {
    const { incidents } = await attach(
      { timeline: opened(), incidentsById: { [PAST_ID]: { number: 42, title: 'Cache stampede' } } },
      { kind: 'past_incident', ref: { incidentId: PAST_ID } },
    );
    expect(incidents.appendEvent.mock.calls[0][2].payload).toEqual({ kind: 'past_incident', ref: { incidentId: PAST_ID }, label: 'Acme 42: Cache stampede' });
    const untitled = await attach({ timeline: opened(), incidentsById: { [PAST_ID]: { number: 7, title: null } } }, { kind: 'past_incident', ref: { incidentId: PAST_ID } });
    expect(untitled.incidents.appendEvent.mock.calls[0][2].payload).toMatchObject({ label: 'Acme 7' });
  });

  it('past_incident: 400 for an incident the tenant-scoped read cannot see, a non-uuid, or the incident itself', async () => {
    await expect(attach({ timeline: opened() }, { kind: 'past_incident', ref: { incidentId: PAST_ID } })).rejects.toThrow(
      new BadRequestException(`unknown incident: ${PAST_ID}`),
    );
    await expect(attach({ timeline: opened() }, { kind: 'past_incident', ref: { incidentId: 'inc-9' } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(attach({ timeline: opened() }, { kind: 'past_incident', ref: { incidentId: 'inc-1' } })).rejects.toThrow(
      new BadRequestException('an incident cannot attach itself'),
    );
  });

  it('a label longer than 120 chars is cut to 120; a client displayName never reaches the payload', async () => {
    const long = 'x'.repeat(200);
    const { incidents } = await attach({ timeline: opened() }, {
      kind: 'window',
      ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' },
      label: long,
    });
    const payload = incidents.appendEvent.mock.calls[0][2].payload as Record<string, unknown>;
    expect((payload['label'] as string).length).toBe(120);
    expect(Object.keys(payload).sort()).toEqual(['kind', 'label', 'ref']);
  });

  it('a stale expectedSeq is retried against the re-read head, then surfaced as the 409 it is', async () => {
    const { svc, incidents } = makeService({ timeline: opened(), conflictsBeforeAppend: 1 });
    const appended = await svc.attach('acme', 'inc-1', 'h1', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' } });
    expect(incidents.appendEvent).toHaveBeenCalledTimes(2);
    expect(incidents.appendEvent.mock.calls.map((c) => c[2].expectedSeq)).toEqual([1, 2]);
    expect(appended.seq).toBe(2);

    const stuck = makeService({ timeline: opened(), conflictsBeforeAppend: 99 });
    await expect(stuck.svc.attach('acme', 'inc-1', 'h1', { kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' } })).rejects.toBeInstanceOf(ConflictException);
    expect(stuck.incidents.appendEvent).toHaveBeenCalledTimes(3);
  });

  it('an unknown incident 404s before any validation runs', async () => {
    const { svc, tx } = makeService();
    await expect(svc.attach('acme', 'missing', 'h1', { kind: 'component', ref: { elementId: ELEMENT_ID } })).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.architectureElement.findFirst).not.toHaveBeenCalled();
  });

  it('detach: appends context.detached naming a live attachment, as the caller', async () => {
    const timeline = [...opened(), row(1, 'context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'web' }, label: 'acme/web' })];
    const { svc, incidents } = makeService({ timeline });
    const appended = await svc.detach('acme', 'inc-1', 'h2', 1);
    expect(incidents.appendEvent).toHaveBeenCalledWith('acme', 'inc-1', { type: 'context.detached', expectedSeq: 2, payload: { attachedSeq: 1 } }, 'h2');
    expect(appended).toMatchObject({ seq: 2, type: 'context.detached', actorId: 'h2' });
  });

  it('detach: 400 for a seq that was never attached, already detached, or a window a newer window replaced', async () => {
    const w = (since: string) => ({ since, until: '2026-09-21T12:00:00.000Z' });
    const timeline = [
      ...opened(),
      row(1, 'context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'web' }, label: 'acme/web' }),
      row(2, 'context.detached', { attachedSeq: 1 }),
      row(3, 'context.attached', { kind: 'window', ref: w('2026-09-21T10:00:00.000Z'), label: 'w1' }),
      row(4, 'context.attached', { kind: 'window', ref: w('2026-09-21T11:00:00.000Z'), label: 'w2' }),
    ];
    const { svc, incidents } = makeService({ timeline });
    for (const seq of [0, 1, 3, 99]) {
      await expect(svc.detach('acme', 'inc-1', 'h1', seq)).rejects.toThrow(new BadRequestException(`not a live attachment: ${seq}`));
    }
    await expect(svc.detach('acme', 'inc-1', 'h1', -1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.detach('acme', 'inc-1', 'h1', 1.5)).rejects.toBeInstanceOf(BadRequestException);
    expect(incidents.appendEvent).not.toHaveBeenCalled();
    await expect(svc.detach('acme', 'inc-1', 'h1', 4)).resolves.toMatchObject({ type: 'context.detached' });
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
