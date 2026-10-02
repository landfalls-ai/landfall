// practice-test-kit.ts — an in-memory stand-in for everything a demo run touches,
// shared by the practice specs: the `practice_runs` table (with its one-active-run
// rule), the run's room-scoped connection, the room's incident and timeline, the
// trigger core that opens the room, and a sandbox that holds objects in memory so
// the REAL scenarios run against it. No Nest, no database, no network.
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@landfall/persistence';
import { practice } from '@landfall/simulation';
import { PracticeRunsService } from '../practice-runs.service';
import type { PracticeRunRow } from '../practice-view';

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
export const DANA = '33333333-3333-4333-8333-333333333333';
export const SLUG = 'acme';
export const WEB = 'https://app.test';
export const PUBLIC_SANDBOX = 'https://sandbox.test';

type Where = Record<string, unknown>;

function matches(row: Record<string, unknown>, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; not?: unknown };
      if (Array.isArray(c.in)) return c.in.includes(value);
      if ('not' in c) return value !== c.not;
      return false;
    }
    return value === cond;
  });
}

export interface TimelineRow {
  seq: number;
  type: string;
  actorType: string;
  actorId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

export interface ConnectionRow {
  tenantId: string;
  integrationId: string;
  connectionId: string;
  label?: string;
  configured: boolean;
  scopeIncidentId: string | null;
  /** The non-secret config, and the names of the secrets held (never a value). */
  config: Record<string, unknown>;
  secretKeys: string[];
}

/** A sandbox that keeps objects in memory and accepts every metric point and log line. */
export class MemorySandbox implements practice.PracticeIo {
  readonly objects = new Map<string, string>();
  readonly deletedBuckets: string[] = [];
  points = 0;
  failing = false;

  private check(): void {
    if (this.failing) throw new Error('ECONNREFUSED sandbox');
  }
  async putMetricPoints(points: practice.PracticeMetricPoint[]): Promise<number> {
    this.check();
    this.points += points.length;
    return 1;
  }
  async putLogEvents(): Promise<number> {
    this.check();
    return 1;
  }
  async ensureLogStream(): Promise<void> {
    this.check();
  }
  async deleteLogGroup(): Promise<void> {
    this.check();
  }
  async ensureBucket(): Promise<void> {
    this.check();
  }
  async enableVersioning(): Promise<void> {
    this.check();
  }
  async putObject(bucket: string, key: string, body: string): Promise<void> {
    this.check();
    this.objects.set(`${bucket}/${key}`, body);
  }
  async getObjectText(bucket: string, key: string): Promise<{ text: string } | undefined> {
    this.check();
    const text = this.objects.get(`${bucket}/${key}`);
    return text === undefined ? undefined : { text };
  }
  async deleteBucket(bucket: string): Promise<void> {
    this.check();
    this.deletedBuckets.push(bucket);
    for (const key of [...this.objects.keys()]) if (key.startsWith(`${bucket}/`)) this.objects.delete(key);
  }
}

export interface KitOptions {
  /** `PRACTICE_ENABLED` as a predicate over the slug. Default: on. */
  enabled?: (slug: string) => boolean;
  maxConcurrent?: number;
  /** Make one step of opening the room fail. */
  failAt?: 'prepare' | 'configure' | 'ingest' | 'mark';
  /** `landfall_count_active_practice_runs()` does not exist (a `db push` schema). */
  noCountFunction?: boolean;
}

export function buildKit(opts: KitOptions = {}) {
  const runs: PracticeRunRow[] = [];
  const connections: ConnectionRow[] = [];
  const incidents = new Map<string, { id: string; tenantId: string; number: number; status: string | null }>();
  const timelines = new Map<string, TimelineRow[]>();
  const sandbox = new MemorySandbox();
  const order: string[] = [];
  let incidentSeq = 171;
  // The service reads the real clock when it opens a room, so the kit's own stamps
  // start from it too: a test moves time by passing its own `now` to `tickRun`.
  let clock = Date.now();
  /** When set, the next `practiceRun.create` loses the one-active-run race. */
  const race = { loseNextCreate: false };

  const active = (r: PracticeRunRow): boolean => r.state === 'preparing' || r.state === 'running';

  const tx = {
    $executeRaw: async () => 1,
    practiceRun: {
      create: async ({ data }: { data: Partial<PracticeRunRow> & { id: string; tenantId: string } }) => {
        if (race.loseNextCreate || runs.some((r) => r.tenantId === data.tenantId && active(r))) {
          race.loseNextCreate = false;
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        }
        const now = new Date(clock);
        const row = {
          failure: null,
          incidentId: null,
          engineState: null,
          hintsOpened: 0,
          startedAt: now,
          lastActivityAt: now,
          solvedAt: null,
          endedAt: null,
          endReason: null,
          ...data,
        } as PracticeRunRow;
        runs.push(row);
        return { ...row };
      },
      findFirst: async ({ where }: { where: Where }) => {
        const found = [...runs].reverse().find((r) => matches(r as unknown as Record<string, unknown>, where));
        return found ? { ...found } : null;
      },
      findMany: async ({ where }: { where: Where }) => runs.filter((r) => matches(r as unknown as Record<string, unknown>, where)).map((r) => ({ ...r })),
      updateMany: async ({ where, data }: { where: Where; data: Partial<PracticeRunRow> }) => {
        const hit = runs.filter((r) => matches(r as unknown as Record<string, unknown>, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      },
      deleteMany: async ({ where }: { where: Where }) => {
        const hit = runs.filter((r) => matches(r as unknown as Record<string, unknown>, where));
        for (const r of hit) runs.splice(runs.indexOf(r), 1);
        return { count: hit.length };
      },
    },
    integrationConfig: {
      updateMany: async ({ where, data }: { where: Where; data: Partial<ConnectionRow> }) => {
        const hit = connections.filter((c) => matches(c as unknown as Record<string, unknown>, where));
        for (const c of hit) Object.assign(c, data);
        return { count: hit.length };
      },
    },
    incident: {
      findFirst: async ({ where }: { where: { id: string } }) => incidents.get(where.id) ?? null,
    },
    organization: {
      findUnique: async () => ({ name: 'Acme', slug: SLUG }),
    },
    timelineEvent: {
      findFirst: async ({ where }: { where: { incidentId: string; actorType?: { not: string } } }) => {
        const rows = (timelines.get(where.incidentId) ?? []).filter((e) => !where.actorType || e.actorType !== where.actorType.not);
        const last = rows[rows.length - 1];
        return last ? { seq: BigInt(last.seq), occurredAt: last.occurredAt } : null;
      },
      findMany: async ({ where }: { where: { incidentId: string; type?: string } }) =>
        (timelines.get(where.incidentId) ?? []).filter((e) => !where.type || e.type === where.type).map((e) => ({ type: e.type, payload: e.payload })),
    },
  };

  const prisma = {
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    $queryRaw: jest.fn(async () => {
      if (opts.noCountFunction) {
        throw new Prisma.PrismaClientKnownRequestError('function does not exist', { code: 'P2010', clientVersion: 'test', meta: { code: '42883' } });
      }
      return [{ count: runs.filter(active).length }];
    }),
    practiceRun: {
      count: jest.fn(async () => runs.filter(active).length),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (where.id === DANA ? { displayName: 'Dana', email: 'dana@acme.test' } : null)),
    },
  };

  const config = {
    practiceEnabledFor: (slug: string) => (opts.enabled ? opts.enabled(slug) : true),
    practiceMaxConcurrent: opts.maxConcurrent ?? 1,
    webBaseUrl: WEB,
  };

  const appendSystemEvent = jest.fn(async (_slug: string, incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
    if (opts.failAt === 'mark' && dto.type === 'demo.marked' && !order.includes('mark-failed')) {
      order.push('mark-failed');
      throw new Error('timeline unavailable');
    }
    const rows = timelines.get(incidentId) ?? [];
    if (rows.some((e) => e.seq === dto.expectedSeq)) throw new ConflictException('expectedSeq stale, retry');
    rows.push({ seq: dto.expectedSeq, type: dto.type, actorType: 'system', actorId, payload: dto.payload, occurredAt: new Date(clock) });
    timelines.set(incidentId, rows);
    if (dto.type === 'status.changed') incidents.get(incidentId)!.status = dto.payload['status'] as string;
    order.push(`append:${dto.type}`);
  });

  const ingestPractice = jest.fn(async (
    normalized: { source: string; title: string },
    org: { id: string; slug: string },
    afterCreate: (incidentId: string, t: unknown) => Promise<unknown>,
    marker?: Record<string, unknown>,
  ) => {
    if (opts.failAt === 'ingest') throw new Error('trigger core unavailable');
    const number = incidentSeq + 1;
    const incidentId = `aaaaaaaa-aaaa-4aaa-8aaa-${String(number).padStart(12, '0')}`;
    // Inside the incident's creation transaction, as the real trigger core does it:
    // a hook that throws rolls the incident back, so it never exists.
    const before = { runs: runs.map((r) => ({ ...r })), connections: connections.map((c) => ({ ...c })) };
    try {
      await afterCreate(incidentId, tx);
    } catch (error) {
      runs.splice(0, runs.length, ...before.runs);
      connections.splice(0, connections.length, ...before.connections);
      order.push('incident-rolled-back');
      throw error;
    }
    incidentSeq = number;
    incidents.set(incidentId, { id: incidentId, tenantId: org.id, number, status: 'open' });
    order.push('incident-created');
    timelines.set(incidentId, [
      { seq: 0, type: 'incident.triggered', actorType: 'system', actorId: normalized.source, payload: { ...(marker ?? {}), source: normalized.source, title: normalized.title }, occurredAt: new Date(clock) },
      { seq: 1, type: 'severity.proposed', actorType: 'system', actorId: normalized.source, payload: { severity: 'sev2' }, occurredAt: new Date(clock) },
    ]);
    return { outcome: 'opened', incidentId, tenantId: org.id, entity: { kind: 'cloudfront_distribution', id: 'E123ABC' }, proposedSeverity: 'sev2', workspaceUrl: '' };
  });

  const configure = jest.fn(async (_slug: string, integrationId: string, cfg: Record<string, unknown>, options: { connectionId: string; label?: string; scopeIncidentId?: string }) => {
    if (opts.failAt === 'configure') throw new Error('credentials were refused by the provider');
    const { secretAccessKey: _secret, ...nonSecrets } = cfg;
    void _secret;
    connections.push({
      tenantId: TENANT,
      integrationId,
      connectionId: options.connectionId,
      label: options.label,
      configured: true,
      scopeIncidentId: options.scopeIncidentId ?? null,
      config: nonSecrets,
      secretKeys: ['secretAccessKey'],
    });
    order.push('connection-created');
    return { integrationId, connectionId: options.connectionId, configured: true };
  });

  const find = (tenantId: string, integrationId: string, connectionId: string): number =>
    connections.findIndex((c) => c.tenantId === tenantId && c.integrationId === integrationId && c.connectionId === connectionId);
  const store = {
    remove: jest.fn(async (tenantId: string, integrationId: string, connectionId: string) => {
      const i = find(tenantId, integrationId, connectionId);
      if (i >= 0) connections.splice(i, 1);
      order.push('connection-removed');
    }),
    // The store's own save: a wholesale replace of the row's config and secrets.
    save: jest.fn(
      async (
        tenantId: string,
        entry: { integrationId: string; connectionId: string; label?: string; configured: boolean; nonSecrets: Record<string, unknown>; secrets: Record<string, unknown>; scopeIncidentId?: string },
      ) => {
        const row: ConnectionRow = {
          tenantId,
          integrationId: entry.integrationId,
          connectionId: entry.connectionId,
          label: entry.label,
          configured: entry.configured,
          scopeIncidentId: entry.scopeIncidentId ?? null,
          config: entry.nonSecrets,
          secretKeys: Object.keys(entry.secrets),
        };
        const i = find(tenantId, entry.integrationId, entry.connectionId);
        if (i >= 0) connections[i] = { ...row, scopeIncidentId: entry.scopeIncidentId ?? connections[i].scopeIncidentId };
        else connections.push(row);
        order.push(entry.configured ? 'connection-saved' : 'connection-tombstoned');
      },
    ),
  };

  const diagnosis = {
    launch: jest.fn(async (_slug: string, incidentId: string) => {
      order.push('beacon-launched');
      return { status: 'started', incidentId };
    }),
  };

  /** A prepare that can be held open, to end a run while its sandbox is still being built. */
  const gate: { hold?: Promise<void> } = {};

  const engine = {
    publicAccess: (accountId: string): practice.SandboxAccess => ({ endpoint: PUBLIC_SANDBOX, region: 'us-east-1', accessKeyId: accountId, secretAccessKey: 'test' }),
    prepare: jest.fn(async (scenario: practice.AnyPracticeScenario, run: { bucket: string }, now: number, seed: number) => {
      if (gate.hold) await gate.hold;
      if (opts.failAt === 'prepare') throw new Error('ECONNREFUSED sandbox');
      order.push('sandbox-prepared');
      return scenario.prepare(sandbox, { now, seed, bucket: run.bucket });
    }),
    tick: jest.fn(async (scenario: practice.AnyPracticeScenario, _run: unknown, state: practice.PracticeState, now: number) => scenario.tick(sandbox, state, now)),
    cleanup: jest.fn(async (scenario: practice.AnyPracticeScenario | undefined, run: { bucket: string }, state: practice.PracticeState | null) => {
      order.push('sandbox-cleaned');
      if (scenario && state) await scenario.cleanup(sandbox, state);
      else if (scenario) await scenario.cleanupPartial(sandbox, { bucket: run.bucket });
      else await sandbox.deleteBucket(run.bucket);
    }),
  };

  const audit = { record: jest.fn(async () => undefined) };

  const service = new PracticeRunsService(
    prisma as never,
    config as never,
    { appendSystemEvent } as never,
    { ingestPractice } as never,
    { configure } as never,
    store as never,
    diagnosis as never,
    engine as never,
    audit as never,
  );

  return {
    service,
    prisma,
    config,
    runs,
    connections,
    incidents,
    timelines,
    sandbox,
    order,
    race,
    gate,
    engine,
    audit,
    appendSystemEvent,
    ingestPractice,
    configure,
    store,
    diagnosis,
    /** Move the kit's clock (the time rows and events are stamped with). */
    setClock: (ms: number) => {
      clock = ms;
    },
    clock: () => clock,
    /** The stored row, by id. */
    row: (id: string): PracticeRunRow => runs.find((r) => r.id === id)!,
    /** Something a person or an agent wrote in the room. */
    say: (incidentId: string, actorType: 'human' | 'agent', at: number) => {
      const rows = timelines.get(incidentId)!;
      rows.push({ seq: rows.length ? Math.max(...rows.map((e) => e.seq)) + 1 : 0, type: 'chat.message', actorType, actorId: DANA, payload: { text: 'hello' }, occurredAt: new Date(at) });
    },
  };
}

export type Kit = ReturnType<typeof buildKit>;

/** What is left of a run's connection once its demo is over: a tombstone, still scoped to the room, holding no secret. */
export function tombstoneOf(run: PracticeRunRow) {
  return {
    tenantId: run.tenantId,
    integrationId: 'aws',
    connectionId: run.connectionId,
    label: 'Demo sandbox (ended)',
    configured: false,
    scopeIncidentId: run.incidentId,
    config: { provenance: 'demo-sandbox' },
    secretKeys: [],
  };
}

/** Start a scenario and wait for the room to open (or the start to fail). */
export async function startAndSettle(kit: Kit, scenario = 'one-bad-value') {
  const view = await kit.service.start(SLUG, TENANT, DANA, scenario);
  await kit.service.settled(view.id);
  return view;
}
