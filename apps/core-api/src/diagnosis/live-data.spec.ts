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
