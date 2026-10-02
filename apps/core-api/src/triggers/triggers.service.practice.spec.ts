// triggers.service.practice.spec.ts — specs/20261002-124029-practice-rooms (Demo sandbox).
//
// `ingestPractice` opens a demo room from the alert its scenario raises. It goes
// through the same core every trigger does, with three differences this file pins:
// a maintenance window cannot swallow it, it never auto-starts Beacon (the caller
// marks the room first and launches the investigation itself), and the caller's
// `afterCreate` runs inside the incident's creation transaction.
import { practice } from '@landfall/simulation';
import { TriggersService } from './triggers.service';
import { normalizeAutomated } from './normalize';
import type { TriggerOrg } from './ingest-token.guard';

const ORG: TriggerOrg = { id: '77777777-7777-7777-8777-777777777777', slug: 'acme' };
const ACCESS: practice.SandboxAccess = { endpoint: 'https://sandbox.example', region: 'us-east-1', accessKeyId: '418204776193', secretAccessKey: 'test' };
const T0 = Date.UTC(2026, 9, 2, 10, 30, 0);

/** A sandbox that accepts everything and holds nothing: enough to prepare a scenario's state. */
const NO_SANDBOX: practice.PracticeIo = {
  putMetricPoints: async () => 0,
  putLogEvents: async () => 0,
  ensureLogStream: async () => undefined,
  deleteLogGroup: async () => undefined,
  ensureBucket: async () => undefined,
  enableVersioning: async () => undefined,
  putObject: async () => undefined,
  getObjectText: async () => undefined,
  deleteBucket: async () => undefined,
};

async function alertOf(key: string): Promise<practice.ScenarioAlert> {
  const scenario = practice.scenarioByKey(key)!;
  const state = await scenario.prepare(NO_SANDBOX, { now: T0, seed: 7, bucket: 'demo-x-config' });
  return scenario.alert(state, ACCESS);
}

function build(opts: { diagnosisAutostart?: boolean; windowMatches?: boolean } = {}) {
  const order: string[] = [];
  const tx = { marker: 'tx' };
  const incidents = {
    // `withTenant` hands its callback the transaction; `create` must be given that same one.
    create: jest.fn(async (_slug: string, _actor: string, passedTx: unknown, _source: string) => {
      order.push((passedTx as { marker?: string } | undefined)?.marker === 'tx' ? 'create-in-tx' : 'create-own-tx');
      return { id: 'inc-demo' };
    }),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string }, _actor: string) => {
      order.push(dto.type);
    }),
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => {
      order.push('tx-open');
      const out = await fn({ ...tx, $executeRaw: jest.fn(async () => 1) });
      order.push('tx-commit');
      return out;
    }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: opts.diagnosisAutostart ?? false };
  const diagnosis = { launch: jest.fn(async () => ({ status: 'started', incidentId: 'inc-demo' })) };
  const maintenanceWindows = {
    isSuppressed: jest.fn(async () => (opts.windowMatches ? ['win-1'] : [])),
    recordSuppressed: jest.fn(async () => undefined),
  };
  const service = new TriggersService(
    incidents as never,
    prisma as never,
    audit as never,
    config as never,
    diagnosis as never,
    {} as never,
    undefined,
    undefined,
    maintenanceWindows as never,
  );
  return { service, incidents, audit, diagnosis, maintenanceWindows, order };
}

describe('a scenario alert is a CloudWatch alarm the real normalizer accepts', () => {
  it.each([
    ['one-bad-value', 'web-edge-5xx-E123ABC'],
    ['everything-is-red', 'web-edge-global-5xx-E123ABC'],
  ])('%s', async (key, alarm) => {
    const alert = await alertOf(key);
    expect(alert.source).toBe('cloudwatch');
    const normalized = normalizeAutomated(alert.payload);
    expect(normalized.source).toBe('cloudwatch');
    expect(normalized.kind).toBe('trigger');
    expect(normalized.title).toMatch(/5xx/);
    expect(normalized.entityHints).toContain('DistributionId:E123ABC');
    expect(normalized.severityHints).toMatchObject({ state: 'ALARM', metric: '5xxErrorRate', threshold: 5 });
    // The alarm's identity embeds the run's own account id, so it can never be the
    // identity of an alarm in a real account.
    expect(normalized.externalRef).toMatchObject({ system: 'cloudwatch', id: `cloudwatch:arn:aws:cloudwatch:us-east-1:${ACCESS.accessKeyId}:alarm:${alarm}` });
    expect(normalized.deliveryIdSource).toBe('provider');
  });
});

describe('TriggersService.ingestPractice', () => {
  const normalized = async () => normalizeAutomated((await alertOf('one-bad-value')).payload);

  it('opens a real incident: created inside one transaction with the caller hook, then triggered at seq 0', async () => {
    const { service, incidents, order } = build();
    const afterCreate = jest.fn(async (incidentId: string, _tx: unknown) => {
      order.push(`afterCreate:${incidentId}`);
    });

    const marker = { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' }, source: 'forged', ingest: 'forged' };
    const result = await service.ingestPractice(await normalized(), ORG, afterCreate, marker);

    expect(result).toMatchObject({ outcome: 'opened', incidentId: 'inc-demo', tenantId: ORG.id, proposedSeverity: 'sev2' });
    expect(result.entity).toEqual({ kind: 'cloudfront_distribution', id: 'E123ABC' });
    // The hook ran after the row was created and before the transaction committed,
    // and nothing was appended to the timeline until after the commit.
    expect(order.slice(0, 5)).toEqual(['tx-open', 'create-in-tx', 'afterCreate:inc-demo', 'tx-commit', 'incident.triggered']);
    expect(afterCreate).toHaveBeenCalledTimes(1);
    expect(afterCreate.mock.calls[0][1]).toBeDefined();
    // Told it is synthetic, so `incident.created` reports `is_demo: true`.
    expect(incidents.create).toHaveBeenCalledWith('acme', 'cloudwatch', expect.anything(), 'trigger', undefined, true);

    const triggered = incidents.appendSystemEvent.mock.calls[0] as unknown as [string, string, { type: string; expectedSeq: number; payload: Record<string, unknown> }, string];
    expect(triggered[2]).toMatchObject({ type: 'incident.triggered', expectedSeq: 0 });
    // The marker rides the seq-0 alert, and can never override a field the schema names.
    expect(triggered[2].payload).toMatchObject({
      synthetic: true,
      practice: { runId: 'run-1' },
      source: 'cloudwatch',
      ingest: 'internal',
      externalRef: { system: 'cloudwatch' },
    });
    expect(triggered[3]).toBe('cloudwatch');
    expect(incidents.appendSystemEvent.mock.calls[1][2]).toMatchObject({ type: 'severity.proposed', expectedSeq: 1 });
  });

  it('without a marker it creates the incident exactly as every other trigger does', async () => {
    const { service, incidents } = build();
    await service.ingestPractice(await normalized(), ORG, async () => undefined);
    expect(incidents.create).toHaveBeenCalledWith('acme', 'cloudwatch', expect.anything(), 'trigger');
  });

  it('is never swallowed by a maintenance window', async () => {
    const { service, incidents, maintenanceWindows } = build({ windowMatches: true });
    const result = await service.ingestPractice(await normalized(), ORG, async () => undefined);
    expect(result.outcome).toBe('opened');
    expect(incidents.create).toHaveBeenCalledTimes(1);
    expect(maintenanceWindows.isSuppressed).not.toHaveBeenCalled();
    expect(maintenanceWindows.recordSuppressed).not.toHaveBeenCalled();
  });

  it('never auto-starts Beacon, whatever DIAGNOSIS_AUTOSTART says: the caller launches it after marking the room', async () => {
    const { service, diagnosis } = build({ diagnosisAutostart: true });
    await service.ingestPractice(await normalized(), ORG, async () => undefined);
    expect(diagnosis.launch).not.toHaveBeenCalled();
  });

  it('a failing hook opens no room: nothing is appended and the error reaches the caller', async () => {
    const { service, incidents } = build();
    await expect(
      service.ingestPractice(await normalized(), ORG, async () => {
        throw new Error('scope update failed');
      }),
    ).rejects.toThrow('scope update failed');
    expect(incidents.appendSystemEvent).not.toHaveBeenCalled();
  });
});
