// live-data.spec.ts — feature 051 (T005) GATE for US1: the diagnosis run's
// permitted scope follows the ORGANIZATION'S OWN configured connections, not a
// fixed AWS-only constant (FR-001, FR-002, FR-003), and the discover port hands
// back a configured non-CloudWatch source's raw response verbatim (FR-005).
//
// Everything here is pure and in-process: `SignalsService` is a hand-built
// double, so nothing touches Prisma, the registry, or a provider. The two things
// worth asserting are (1) which sources a run may address, and (2) WHICH source
// the port actually invoked — the mock's received `source` argument, not the
// return shape, because the bug this feature fixes was a call that looked right
// and went somewhere else.
import { FakeSourcePlugin as FakeKindSource, PluginRegistry, type ConnectedPlugin, type RawResult, type SourceKind, type SourcePlugin, type TenantContext } from '@landfall/signals';
import type { SignalsService } from '../signals/signals.service';
import { FakeSourcePlugin } from '../signals/test-fixtures/fake-plugin';
import { buildLiveScope, buildLiveDataPorts } from './live-data';

const TENANT: TenantContext = { tenantId: 'tenant-acme', actorId: 'diagnosis-agent' };
const INCIDENT_ID = 'inc-cf-5xx-001';

/** An operation descriptor with the advisory fields the registry always carries
 * (20260906-204144-data-source-sdk: `kind` is required on every descriptor). */
const op = (operation: string, kind: SourceKind = 'metrics') => ({ operation, kind, description: `${operation} (test)`, params: {} });

/** The CloudWatch connection as the registry reports it (feature 002 shape). */
const CLOUDWATCH: ConnectedPlugin = {
  source: 'cloudwatch',
  operations: [op('getMetricStatistics'), op('filterLogEvents', 'logs')],
  kinds: ['metrics', 'logs'],
};

/** The Datadog connection — a different source with its OWN operation vocabulary. */
const DATADOG: ConnectedPlugin = {
  source: 'datadog',
  operations: [op('queryMetrics'), op('listLogs', 'logs')],
  kinds: ['metrics', 'logs'],
};

interface SignalsDouble {
  service: SignalsService;
  listPlugins: jest.Mock<Promise<ConnectedPlugin[]>, [string]>;
  incidentCatalog: jest.Mock<Promise<ConnectedPlugin[]>, [string, string]>;
  invoke: jest.Mock<
    Promise<RawResult>,
    [string, string, Record<string, unknown>, TenantContext, (string | undefined)?]
  >;
}

/**
 * A `SignalsService` stand-in exposing only the methods the live ports use.
 * Cast rather than mocked wholesale so a change to either signature breaks this
 * file at compile time instead of silently passing against a stale shape.
 */
function signalsDouble(plugins: ConnectedPlugin[], raw: unknown = { ok: true }): SignalsDouble {
  const listPlugins = jest.fn(async (_tenantId: string) => plugins);
  const invoke = jest.fn(
    async (
      source: string,
      operation: string,
      params: Record<string, unknown>,
      _ctx: TenantContext,
      _incidentId?: string,
    ): Promise<RawResult> => ({
      source,
      operation,
      params,
      fetchedAt: '2026-08-06T00:00:00.000Z',
      raw,
    }),
  );
  // The room's catalog (`incidentCatalog`) is the organization's listing narrowed by what the room
  // attached; this double has no room, so it is the listing itself.
  const incidentCatalog = jest.fn(async (tenantId: string, _incidentId: string) => listPlugins(tenantId));
  return { service: { listPlugins, incidentCatalog, invoke } as unknown as SignalsService, listPlugins, incidentCatalog, invoke };
}

/** The operation names one capability advertises. */
const opsOf = (scope: Awaited<ReturnType<typeof buildLiveScope>>, source: string) =>
  scope.capabilities
    .filter((c) => c.source === source)
    .flatMap((c) => c.operations.map((o) => o.operation));

const sourcesOf = (scope: Awaited<ReturnType<typeof buildLiveScope>>) =>
  scope.capabilities.map((c) => c.source);

describe('buildLiveScope — the run scope is a per-source capability catalog derived from configured connections (051 → 079)', () => {
  it('(a) a Datadog-only organization gets a datadog capability and NOT a cloudwatch one', async () => {
    const signals = signalsDouble([DATADOG]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(sourcesOf(scope)).toEqual(['datadog']);
    // The organization's own operations came along; CloudWatch's did not, because
    // the CloudFront-5xx bootstrap is additive ONLY when CloudWatch is connected.
    expect(opsOf(scope, 'datadog')).toEqual(['queryMetrics', 'listLogs']);
    expect(opsOf(scope, 'cloudwatch')).toEqual([]);
    // The lookup is per-organization, not process-wide (feature 046, FR-033).
    expect(signals.listPlugins).toHaveBeenCalledWith(TENANT.tenantId);
  });

  // Found on production 2026-10-04: a room scoped to one cluster and one database still sent Beacon to
  // every connection the organization had (a GitHub code search then overflowed the model's context).
  it('(a.0) in a room, the scope is the room\'s catalog: what the room attached narrows what Beacon is offered', async () => {
    const signals = signalsDouble([DATADOG, CLOUDWATCH]);
    signals.incidentCatalog.mockResolvedValueOnce([DATADOG]);

    const scope = await buildLiveScope(signals.service, TENANT, INCIDENT_ID);

    expect(signals.incidentCatalog).toHaveBeenCalledWith(TENANT.tenantId, INCIDENT_ID);
    expect(sourcesOf(scope)).toEqual(['datadog']);
  });

  it('(a.i — 079 FR-002) descriptor docs ride the capability VERBATIM (description + params)', async () => {
    const descriptor = {
      operation: 'query',
      kind: 'logs' as const,
      description: 'Coralogix DataPrime/Lucene query — run a query against Coralogix log data.',
      params: { query: 'DataPrime or Lucene query string', syntax: "optional: 'dataprime' | 'lucene'" },
    };
    const signals = signalsDouble([{ source: 'coralogix', operations: [descriptor], kinds: ['logs'] }]);

    const scope = await buildLiveScope(signals.service, TENANT);

    // Verbatim carriage is what lets the opening prompt teach the model each
    // source's real vocabulary — the half of issue #1156 the old flat union
    // threw away.
    expect(scope.capabilities).toEqual([{ source: 'coralogix', operations: [descriptor] }]);
  });

  it('(b) an organization with nothing configured gets an EMPTY catalog (run still constructible)', async () => {
    const signals = signalsDouble([]);

    const scope = await buildLiveScope(signals.service, TENANT);

    // Empty, not defaulted. A scope that quietly falls back to CloudWatch is the
    // bug: the agent spends a turn failing on a connection this customer never
    // made, then reasons about the error (FR-002).
    expect(scope.capabilities).toEqual([]);
  });

  it('(c) an organization with BOTH configured gets both capabilities, each with its OWN operations', async () => {
    const signals = signalsDouble([DATADOG, CLOUDWATCH]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(sourcesOf(scope)).toEqual(expect.arrayContaining(['cloudwatch', 'datadog']));
    expect(opsOf(scope, 'cloudwatch')).toEqual(expect.arrayContaining(['getMetricStatistics', 'filterLogEvents']));
    expect(opsOf(scope, 'datadog')).toEqual(['queryMetrics', 'listLogs']);
    // 079: NO cross-source union — datadog's capability must not absorb
    // cloudwatch's verbs, which is the false-allow #1156 verified live.
    expect(opsOf(scope, 'datadog')).not.toContain('getMetricStatistics');
  });

  it('(c.i — 079) the canonical source sorts FIRST (the codegen widget-source fallback depends on it)', async () => {
    const signals = signalsDouble([DATADOG, CLOUDWATCH]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(sourcesOf(scope)[0]).toBe('cloudwatch');
  });

  it('(d) an AWS-only organization keeps the canonical CloudFront-5xx operations (FR-003, no regression)', async () => {
    const signals = signalsDouble([CLOUDWATCH]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(sourcesOf(scope)).toEqual(['cloudwatch']);
    expect(opsOf(scope, 'cloudwatch')).toEqual(expect.arrayContaining(['getMetricStatistics', 'filterLogEvents']));
  });

  it('(d.i) the CloudFront-5xx operation bootstrap survives a NARROWER advertised operation list', async () => {
    // Same organization, but the plugin advertises only one of the two reads. The
    // scenario still resolves — that is what "additive bootstrap" has to mean, or
    // the canonical path breaks the first time a plugin's listing changes.
    const signals = signalsDouble([{ source: 'cloudwatch', operations: [op('getMetricStatistics')], kinds: ['metrics'] }]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(opsOf(scope, 'cloudwatch')).toEqual(expect.arrayContaining(['getMetricStatistics', 'filterLogEvents']));
  });

  it('(e — 079 FR-009/FR-010) TWO connections for one source are TWO capabilities, neither absorbed', async () => {
    const signals = signalsDouble([
      { ...CLOUDWATCH, connectionId: 'landfall-aws', label: 'Landfall AWS (dev)' },
      { ...CLOUDWATCH, connectionId: 'staging-aws' },
    ]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.capabilities).toHaveLength(2);
    expect(scope.capabilities.map((c) => c.connectionId)).toEqual(['landfall-aws', 'staging-aws']);
    expect(scope.capabilities[0].label).toBe('Landfall AWS (dev)');
  });

  it('(e.i — 079 FR-013) a management connection\'s member-account entry keeps its accountId', async () => {
    const signals = signalsDouble([
      { ...CLOUDWATCH, connectionId: 'mgmt' },
      { ...CLOUDWATCH, connectionId: 'mgmt', accountId: '111122223333', label: 'prod-workloads' },
    ]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.capabilities).toHaveLength(2);
    expect(scope.capabilities[1]).toMatchObject({ connectionId: 'mgmt', accountId: '111122223333' });
  });
});

describe('discover port — a configured source answers with its OWN raw response (feature 051, US2 scenario 2 / FR-005)', () => {
  it('(e) routes discovery to Datadog and returns the raw Datadog response verbatim', async () => {
    const datadogRaw = { metrics: ['trace.http.request.duration', 'system.cpu.user'] };
    const signals = signalsDouble([DATADOG], datadogRaw);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const params = { filter: 'service:checkout' };
    const result = (await ports.discover(null, {
      source: 'datadog',
      operation: 'listMetrics',
      params,
    })) as RawResult;

    // The source argument the registry facade actually received — the whole point
    // of the story's acceptance criterion, since a response shape alone cannot
    // tell you which provider produced it.
    expect(signals.invoke).toHaveBeenCalledWith('datadog', 'listMetrics', params, TENANT, INCIDENT_ID);
    // Verbatim: un-normalized, no source-specific reshaping (FR-008).
    expect(result.raw).toBe(datadogRaw);
    expect(result.source).toBe('datadog');
  });

  it('defaults absent params to an empty object rather than passing undefined through', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    await ports.discover(null, { source: 'datadog', operation: 'listMetrics' });

    expect(signals.invoke).toHaveBeenCalledWith('datadog', 'listMetrics', {}, TENANT, INCIDENT_ID);
  });

  it('denies an UNCONFIGURED source before any provider is contacted (FR-006)', async () => {
    const signals = signalsDouble([CLOUDWATCH]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = await ports.discover(null, { source: 'datadog', operation: 'listMetrics' });

    expect(result).toEqual({ error: 'not-configured: this organization has no "datadog" connection' });
    // Never attempted — a scope denial, not a provider failure.
    expect(signals.invoke).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// T011 (US3 / SC-004) — a provider the tree has never heard of.
// ---------------------------------------------------------------------------
//
// SC-004's claim is about a plugin registered AFTER this feature ships. Every
// case above names `datadog`, which exists today — so however green they are,
// they cannot distinguish "generic" from "happens to know about the two
// providers we have". The only honest test of a future provider is one that
// does not exist: `FakeSourcePlugin`'s `'fake-provider'` is not a directory
// under `libs/signals/src/plugins/`, is named nowhere in `live-data.ts`, and is
// registered here purely at test time.
//
// This block deliberately goes through a REAL `PluginRegistry` rather than the
// hand-built double above. The double proves `live-data.ts` passes the right
// source along; only the real registry proves the platform's own routing then
// lands on the plugin object — which is the half of "reachable" that the
// hardcoded `'cloudwatch'` route used to break. Assertions are therefore on
// `fake.calls`, the plugin's own record of being invoked, not on a mock's
// arguments or on a return shape.

/**
 * A `SignalsService` stand-in backed by a real registry: `listPlugins` is the
 * registry's own listing and `invoke` is the registry's own routing. Nothing
 * about which sources exist is stated here — it all follows from what was
 * registered, which is the property under test.
 */
function registryBackedSignals(registry: PluginRegistry): SignalsService {
  return {
    listPlugins: async (_tenantId: string) => registry.list(),
    incidentCatalog: async (_tenantId: string, _incidentId: string) => registry.list(),
    invoke: async (
      source: string,
      operation: string,
      params: Record<string, unknown>,
      ctx: TenantContext,
      _incidentId?: string,
    ) => registry.invoke(source, operation, params, ctx),
  } as unknown as SignalsService;
}

describe('a provider that does not ship yet is reachable with no diagnosis-agent code change (feature 051, US3 / SC-004)', () => {
  let fake: FakeSourcePlugin;
  let registry: PluginRegistry;
  let signals: SignalsService;

  beforeEach(() => {
    fake = new FakeSourcePlugin({
      responses: {
        fetchWidgets: { widgets: ['widget-a'] },
        searchEntries: { entries: [{ message: 'fake entry' }] },
      },
    });
    registry = new PluginRegistry();
    registry.register(fake);
    signals = registryBackedSignals(registry);
  });

  it('buildLiveScope puts the invented source — and its own operation vocabulary, docs included — in scope (079 FR-008a)', async () => {
    const scope = await buildLiveScope(signals, TENANT);

    expect(sourcesOf(scope)).toEqual(['fake-provider']);
    expect(opsOf(scope, 'fake-provider')).toEqual(
      expect.arrayContaining(['fetchWidgets', 'searchEntries']),
    );
    // No CloudWatch bootstrap leaked in: this organization has no CloudWatch
    // connection, so the canonical CloudFront-5xx vocabulary must stay out.
    expect(opsOf(scope, 'fake-provider')).not.toContain('getMetricStatistics');
    expect(opsOf(scope, 'cloudwatch')).toEqual([]);
    // The invented plugin's own descriptor docs came through — a provider that
    // does not exist today is fully described to the agent with zero code
    // change here (spec FR-008a's structural proof).
    for (const capability of scope.capabilities) {
      for (const descriptor of capability.operations) {
        expect(typeof descriptor.description).toBe('string');
        expect(descriptor.description.length).toBeGreaterThan(0);
      }
    }
  });

  it('the generic query route reaches the fake plugin itself', async () => {
    const ports = buildLiveDataPorts(signals, TENANT, INCIDENT_ID);
    const params = { q: 'service:checkout' };

    const result = (await ports.query(null, {
      // Not a key in LIVE_RESOURCES — so this takes the generic route (T009),
      // routing by the source the caller named rather than assuming CloudWatch.
      resource: 'fake/widgets',
      source: 'fake-provider',
      operation: 'fetchWidgets',
      params,
    })) as RawResult;

    expect(fake.calls).toEqual([{ operation: 'fetchWidgets', params, ctx: TENANT }]);
    expect(result.source).toBe('fake-provider');
    expect(result.raw).toEqual({ widgets: ['widget-a'] });
  });

  it('the discover route reaches the fake plugin itself and returns its payload verbatim', async () => {
    const ports = buildLiveDataPorts(signals, TENANT, INCIDENT_ID);

    const result = (await ports.discover(null, {
      source: 'fake-provider',
      operation: 'searchEntries',
      params: { limit: 10 },
    })) as RawResult;

    expect(fake.calls).toEqual([
      { operation: 'searchEntries', params: { limit: 10 }, ctx: TENANT },
    ]);
    // Verbatim, un-normalized — the fixture's own payload, not a common shape.
    expect(result.raw).toEqual({ entries: [{ message: 'fake entry' }] });
  });

  it('still refuses a second invented source that was never registered', async () => {
    const ports = buildLiveDataPorts(signals, TENANT, INCIDENT_ID);

    const result = await ports.discover(null, {
      source: 'other-fake-provider',
      operation: 'fetchWidgets',
    });

    // Genericity is not a bypass: being open to any CONFIGURED source is not the
    // same as being open to any source the model can name (FR-004/FR-006).
    expect(result).toEqual({
      error: 'not-configured: this organization has no "other-fake-provider" connection',
    });
    expect(fake.calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// T008 — the query port routes by source (feature 051, US2)
// ---------------------------------------------------------------------------

/**
 * A Datadog resource key deliberately absent from `LIVE_RESOURCES`. The generic
 * route exists precisely for keys nobody hand-maintained a map entry for — using
 * a canonical key here would exercise the OTHER branch and prove nothing.
 */
const DATADOG_RESOURCE = 'checkout/latency.p99';

describe('query port — a read goes to the source it names, not to a hardcoded one (feature 051, US2 / FR-004, FR-006)', () => {
  it('(a) a canonical LIVE_RESOURCES key with NO source field still invokes cloudwatch', async () => {
    // The exact call shape `chat-reaction.service.ts` and `verification.service.ts`
    // pass today — `query(null, { resource })`, no `source` field anywhere
    // (research.md R3). Both must keep working with zero edits, which is what
    // FR-011 ("the CloudFront-5xx path stays byte-identical") means in practice.
    const signals = signalsDouble([CLOUDWATCH]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    await ports.query(null, { resource: 'cloudfront/5xxErrorRate' });

    expect(signals.invoke).toHaveBeenCalledWith(
      'cloudwatch',
      'getMetricStatistics',
      expect.objectContaining({ Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' }),
      TENANT,
      INCIDENT_ID,
    );
  });

  it('(a.i) a canonical key resolves off its OWN recorded source even when a different source is named', async () => {
    // A CloudFront-shaped key addressed at Datadog (spec Edge Cases). The key's
    // own recorded provider wins — the read is never silently handed to whatever
    // the model happened to type, and the refusal names cloudwatch, the provider
    // actually required, rather than the one that was asked for.
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = await ports.query(null, { resource: 'cloudfront/5xxErrorRate', source: 'datadog' });

    expect(result).toEqual({ error: 'not-configured: this organization has no "cloudwatch" connection' });
    expect(signals.invoke).not.toHaveBeenCalled();
  });

  it('(b) a NON-canonical resource with source: datadog invokes the DATADOG plugin', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const params = { query: 'avg:checkout.latency.p99{env:prod}' };
    await ports.query(null, {
      resource: DATADOG_RESOURCE,
      source: 'datadog',
      operation: 'queryMetrics',
      params,
    });

    // The story's acceptance criterion is explicit that this is asserted on the
    // ARGUMENTS the registry facade received — not on the return shape, which
    // cannot tell you which provider produced it. This is the exact assertion
    // the hardcoded `signals.invoke('cloudwatch', ...)` route used to fail.
    expect(signals.invoke).toHaveBeenCalledTimes(1);
    const [source, operation, sentParams, ctx, incidentId] = signals.invoke.mock.calls[0];
    expect(source).toBe('datadog');
    expect(source).not.toBe('cloudwatch');
    expect(operation).toBe('queryMetrics');
    expect(sentParams).toBe(params);
    expect(ctx).toBe(TENANT);
    expect(incidentId).toBe(INCIDENT_ID);
  });

  it('(b.i) returns the Datadog response verbatim, un-normalized (FR-008)', async () => {
    const datadogRaw = { series: [{ metric: 'checkout.latency.p99', pointlist: [[1, 812]] }] };
    const signals = signalsDouble([DATADOG], datadogRaw);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = (await ports.query(null, {
      resource: DATADOG_RESOURCE,
      source: 'datadog',
      operation: 'queryMetrics',
      params: {},
    })) as RawResult;

    expect(result.source).toBe('datadog');
    expect(result.raw).toBe(datadogRaw);
  });

  it('(b.ii) defaults absent params to an empty object rather than passing undefined through', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    await ports.query(null, { resource: DATADOG_RESOURCE, source: 'datadog', operation: 'queryMetrics' });

    expect(signals.invoke).toHaveBeenCalledWith('datadog', 'queryMetrics', {}, TENANT, INCIDENT_ID);
  });

  it('(c) a source listPlugins does not report is denied, and the provider is NEVER contacted (FR-006)', async () => {
    const signals = signalsDouble([CLOUDWATCH]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = await ports.query(null, {
      resource: DATADOG_RESOURCE,
      source: 'datadog',
      operation: 'queryMetrics',
      params: { query: 'avg:checkout.latency.p99{env:prod}' },
    });

    // Byte-identical to the discover port's refusal above: one scope-denial shape
    // for both ports, so an unconfigured source reads the same way whichever port
    // the model reached for — and is distinguishable from a provider failure,
    // which arrives as a `partial` RawResult (case (d)), never as `{ error }` alone.
    expect(result).toEqual({ error: 'not-configured: this organization has no "datadog" connection' });
    expect(signals.invoke).not.toHaveBeenCalled();
  });

  it('(c.i) an organization with NO configured sources at all denies every query (spec Edge Cases)', async () => {
    const signals = signalsDouble([]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    expect(await ports.query(null, { resource: 'cloudfront/5xxErrorRate' })).toEqual({
      error: 'not-configured: this organization has no "cloudwatch" connection',
    });
    expect(
      await ports.query(null, { resource: DATADOG_RESOURCE, source: 'datadog', operation: 'queryMetrics' }),
    ).toEqual({ error: 'not-configured: this organization has no "datadog" connection' });
    expect(signals.invoke).not.toHaveBeenCalled();
  });

  it('(d) a provider-side failure degrades through the registry envelope rather than throwing', async () => {
    const signals = signalsDouble([DATADOG]);
    // What the registry itself returns when a source fails (FR-010's graceful
    // degradation): a `partial` RawResult carrying the reason — never a throw,
    // and never a silent empty result the agent would read as a real answer.
    signals.invoke.mockResolvedValue({
      source: 'datadog',
      operation: 'queryMetrics',
      params: {},
      fetchedAt: '2026-08-06T00:00:00.000Z',
      raw: null,
      partial: true,
      error: 'datadog: 404 no such metric',
    });
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = (await ports.query(null, {
      resource: 'checkout/does-not-exist',
      source: 'datadog',
      operation: 'queryMetrics',
      params: {},
    })) as RawResult;

    expect(result.partial).toBe(true);
    expect(result.error).toBe('datadog: 404 no such metric');
  });

  it('(d.i) a generic route with no operation is refused gracefully, not sent as an empty call', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = await ports.query(null, { resource: DATADOG_RESOURCE, source: 'datadog' });

    expect(result).toEqual({ error: `no operation supplied for resource: ${DATADOG_RESOURCE}` });
    expect(signals.invoke).not.toHaveBeenCalled();
  });

  it('(079 FR-011) a read naming a connection/account carries BOTH on the TenantContext, never in params', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);
    const params = { query: 'avg:checkout.latency.p99{env:prod}' };

    await ports.query(null, {
      resource: DATADOG_RESOURCE,
      source: 'datadog',
      operation: 'queryMetrics',
      params,
      connection: 'dd-eu',
      account: '111122223333',
    });

    const [, , sentParams, ctx] = signals.invoke.mock.calls[0];
    expect(ctx).toEqual({ ...TENANT, connectionId: 'dd-eu', accountId: '111122223333' });
    // Scoping decisions never travel in provider params (046 research D2).
    expect(sentParams).toBe(params);
    expect(sentParams).not.toHaveProperty('connection');
    expect(sentParams).not.toHaveProperty('account');
  });

  it('(079 FR-015) a read naming NEITHER passes the tenant context through UNCHANGED — same object', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    await ports.query(null, { resource: DATADOG_RESOURCE, source: 'datadog', operation: 'queryMetrics' });

    // Identity, not just equality: single-connection orgs and the canonical-key
    // callers must be byte-identical to pre-079 behavior.
    expect(signals.invoke.mock.calls[0][3]).toBe(TENANT);
  });

  it('(079) the discover port forwards connection/account the same way', async () => {
    const signals = signalsDouble([DATADOG]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    await ports.discover(null, { source: 'datadog', operation: 'listMetrics', connection: 'dd-eu' });

    expect(signals.invoke.mock.calls[0][3]).toEqual({ ...TENANT, connectionId: 'dd-eu' });
  });

  it('(d.ii) an unknown resource with NO source keeps the pre-existing "no such resource" answer', async () => {
    // The canonical-key callers name no source, so a typo from one of them must
    // still report the resource problem it actually has — not a connection
    // problem for a provider nobody mentioned.
    const signals = signalsDouble([CLOUDWATCH]);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = await ports.query(null, { resource: 'cloudfront/typo' });

    expect(result).toEqual({ error: 'no such resource: cloudfront/typo' });
    expect(signals.invoke).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 20260906-204144-data-source-sdk (T034): the KIND-based discovery ports. The agent asks
// for a source's canonical `metrics.list` / `logs.streams`; the port resolves the plugin
// through `SignalsService.pluginFor`, checks the capability, and refuses with the kinds
// the catalog declares when it is absent. The canonical call is audited through
// `invokeCanonical` (asserted here by the mock receiving the envelope's native operation).
// ---------------------------------------------------------------------------

interface KindSignalsDouble {
  service: SignalsService;
  pluginFor: jest.Mock;
  invokeCanonical: jest.Mock;
}

function kindSignalsDouble(plugins: ConnectedPlugin[], plugin: SourcePlugin | undefined, reason = 'not-configured: nope'): KindSignalsDouble {
  const listPlugins = jest.fn(async (_tenantId: string) => plugins);
  const pluginFor = jest.fn(async (_ctx: TenantContext, _source: string) => (plugin ? { plugin } : { reason }));
  const invokeCanonical = jest.fn(
    async (_source: string, _operation: string, _ctx: TenantContext, run: () => Promise<RawResult>, _incidentId?: string) => run(),
  );
  const incidentCatalog = jest.fn(async (tenantId: string, _incidentId: string) => listPlugins(tenantId));
  return { service: { listPlugins, incidentCatalog, pluginFor, invokeCanonical } as unknown as SignalsService, pluginFor, invokeCanonical };
}

const FAKE: ConnectedPlugin = { source: 'fake', operations: new FakeKindSource().operations(), kinds: ['metrics', 'logs'] };

describe('kind-based discovery ports (20260906-204144-data-source-sdk, T034)', () => {
  it('metrics.list resolves the plugin, calls its canonical metrics.list and audits the native operation', async () => {
    const signals = kindSignalsDouble([FAKE], new FakeKindSource({ seed: 'ports' }));
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = (await ports.metrics.list(null, { source: 'fake', match: 'latency', connection: 'c1' })) as RawResult;

    // The plugin is resolved FOR THIS ROOM (demo sandbox, R2); the capability call and its audit keep the caller's context.
    expect(signals.pluginFor).toHaveBeenCalledWith({ ...TENANT, connectionId: 'c1', incidentId: INCIDENT_ID }, 'fake');
    expect(signals.invokeCanonical).toHaveBeenCalledWith('fake', 'metrics.list', { ...TENANT, connectionId: 'c1' }, expect.any(Function), INCIDENT_ID);
    // The plugin picked its own native operation and the filter reached it in its vocabulary.
    expect(result.operation).toBe('listMetrics');
    expect(result.raw).toEqual({ status: 'success', data: ['fake_latency_ms'] });
  });

  it('logs.streams resolves the plugin and calls its canonical logs.streams with the prefix', async () => {
    const signals = kindSignalsDouble([FAKE], new FakeKindSource({ seed: 'ports' }));
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    const result = (await ports.logs.streams(null, { source: 'fake', prefix: 'edge' })) as RawResult;

    expect(signals.pluginFor).toHaveBeenCalledWith({ ...TENANT, incidentId: INCIDENT_ID }, 'fake');
    expect(result.operation).toBe('listStreams');
    expect((result.raw as { streams: Array<{ name: string }> }).streams.map((s) => s.name)).toEqual(['edge-proxy']);
  });

  // specs/20261003-030000-mysql-signals: an involvement-gated source (a cluster, a MySQL agent's
  // databases) is read only for its incident, so the plugin's own canonical call must carry it.
  // Found live: Beacon's metrics.list on an involved cluster was refused as "names no incident".
  it('hands the incident to the plugin on a canonical call, not only to the audit', async () => {
    const seen: TenantContext[] = [];
    const recording = new FakeKindSource({ seed: 'ctx' });
    const original = recording.metrics.list.bind(recording.metrics);
    recording.metrics.list = async (filter, ctx) => {
      seen.push(ctx);
      return original(filter, ctx);
    };
    const signals = kindSignalsDouble([FAKE], recording);
    await buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID).metrics.list(null, { source: 'fake' });
    expect(seen[0]?.incidentId).toBe(INCIDENT_ID);
  });

  it('refuses with kind-not-declared, naming the catalog kinds, when the plugin has no capability for the kind', async () => {
    const changesOnly: SourcePlugin = {
      source: 'github',
      operations: () => [op('searchCode', 'changes'), op('listCommits', 'changes')],
      invoke: async () => { throw new Error('never'); },
    };
    const signals = kindSignalsDouble([{ source: 'github', operations: changesOnly.operations(), kinds: ['changes'] }], changesOnly);
    const ports = buildLiveDataPorts(signals.service, TENANT, INCIDENT_ID);

    expect(await ports.metrics.list(null, { source: 'github' })).toEqual({ error: 'kind-not-declared: github declares changes (no canonical metrics capability)' });
    expect(await ports.logs.streams(null, { source: 'github' })).toEqual({ error: 'kind-not-declared: github declares changes (no canonical logs capability)' });
    expect(signals.invokeCanonical).not.toHaveBeenCalled();
  });

  it('refuses an UNCONFIGURED source before resolving any plugin, and passes a resolver refusal through', async () => {
    const unconfigured = kindSignalsDouble([FAKE], new FakeKindSource());
    const ports = buildLiveDataPorts(unconfigured.service, TENANT, INCIDENT_ID);
    expect(await ports.metrics.list(null, { source: 'datadog' })).toEqual({ error: 'not-configured: this organization has no "datadog" connection' });
    expect(unconfigured.pluginFor).not.toHaveBeenCalled();

    const refused = kindSignalsDouble([FAKE], undefined, 'invalid-config: fake connection is unusable');
    const refusedPorts = buildLiveDataPorts(refused.service, TENANT, INCIDENT_ID);
    expect(await refusedPorts.logs.streams(null, { source: 'fake' })).toEqual({ error: 'invalid-config: fake connection is unusable' });
    expect(refused.invokeCanonical).not.toHaveBeenCalled();
  });
});
