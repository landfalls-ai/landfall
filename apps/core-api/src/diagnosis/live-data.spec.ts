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
import type { ConnectedPlugin, RawResult, TenantContext } from '@landfall/signals';
import type { SignalsService } from '../signals/signals.service';
import { buildLiveScope, buildLiveDataPorts } from './live-data';

const TENANT: TenantContext = { tenantId: 'tenant-acme', actorId: 'diagnosis-agent' };
const INCIDENT_ID = 'inc-cf-5xx-001';

/** An operation descriptor with the advisory fields the registry always carries. */
const op = (operation: string) => ({ operation, description: `${operation} (test)`, params: {} });

/** The CloudWatch connection as the registry reports it (feature 002 shape). */
const CLOUDWATCH: ConnectedPlugin = {
  source: 'cloudwatch',
  operations: [op('getMetricStatistics'), op('filterLogEvents')],
};

/** The Datadog connection — a different source with its OWN operation vocabulary. */
const DATADOG: ConnectedPlugin = {
  source: 'datadog',
  operations: [op('queryMetrics'), op('listLogs')],
};

interface SignalsDouble {
  service: SignalsService;
  listPlugins: jest.Mock<Promise<ConnectedPlugin[]>, [string]>;
  invoke: jest.Mock<
    Promise<RawResult>,
    [string, string, Record<string, unknown>, TenantContext, (string | undefined)?]
  >;
}

/**
 * A `SignalsService` stand-in exposing only the two methods the live ports use.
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
  return { service: { listPlugins, invoke } as unknown as SignalsService, listPlugins, invoke };
}

describe('buildLiveScope — the run scope is derived from configured connections (feature 051, US1)', () => {
  it('(a) a Datadog-only organization gets datadog in scope and NOT cloudwatch', async () => {
    const signals = signalsDouble([DATADOG]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.sources).toContain('datadog');
    expect(scope.sources).not.toContain('cloudwatch');
    // The organization's own operations came along; CloudWatch's did not, because
    // the CloudFront-5xx bootstrap is additive ONLY when CloudWatch is connected.
    expect(scope.operations).toEqual(expect.arrayContaining(['queryMetrics', 'listLogs']));
    expect(scope.operations).not.toContain('getMetricStatistics');
    expect(scope.operations).not.toContain('filterLogEvents');
    // The lookup is per-organization, not process-wide (feature 046, FR-033).
    expect(signals.listPlugins).toHaveBeenCalledWith(TENANT.tenantId);
  });

  it('(b) an organization with neither configured gets an EMPTY source list', async () => {
    const signals = signalsDouble([]);

    const scope = await buildLiveScope(signals.service, TENANT);

    // Empty, not defaulted. A scope that quietly falls back to CloudWatch is the
    // bug: the agent spends a turn failing on a connection this customer never
    // made, then reasons about the error (FR-002).
    expect(scope.sources).toEqual([]);
    expect(scope.operations).toEqual([]);
  });

  it('(c) an organization with BOTH configured gets both sources simultaneously', async () => {
    const signals = signalsDouble([CLOUDWATCH, DATADOG]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.sources).toEqual(expect.arrayContaining(['cloudwatch', 'datadog']));
    expect(scope.operations).toEqual(
      expect.arrayContaining(['getMetricStatistics', 'filterLogEvents', 'queryMetrics', 'listLogs']),
    );
  });

  it('(d) an AWS-only organization keeps the canonical CloudFront-5xx source + operations (FR-003, no regression)', async () => {
    const signals = signalsDouble([CLOUDWATCH]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.sources).toEqual(['cloudwatch']);
    // The two reads the recorded demo/eval scenario needs, present whether or not
    // the CloudWatch plugin's advertised list happens to name them.
    expect(scope.operations).toEqual(expect.arrayContaining(['getMetricStatistics', 'filterLogEvents']));
  });

  it('(d.i) the CloudFront-5xx operation bootstrap survives a NARROWER advertised operation list', async () => {
    // Same organization, but the plugin advertises only one of the two reads. The
    // scenario still resolves — that is what "additive bootstrap" has to mean, or
    // the canonical path breaks the first time a plugin's listing changes.
    const signals = signalsDouble([{ source: 'cloudwatch', operations: [op('getMetricStatistics')] }]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.operations).toEqual(expect.arrayContaining(['getMetricStatistics', 'filterLogEvents']));
  });

  it('does not repeat a source or an operation reported by more than one plugin', async () => {
    const signals = signalsDouble([CLOUDWATCH, { source: 'datadog', operations: [op('getMetricStatistics')] }]);

    const scope = await buildLiveScope(signals.service, TENANT);

    expect(scope.sources).toEqual([...new Set(scope.sources)]);
    expect(scope.operations).toEqual([...new Set(scope.operations)]);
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
