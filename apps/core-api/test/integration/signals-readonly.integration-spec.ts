// Read-only + credential-proxy guarantees (feature 002, US2 — RAW-data plugins).
//
// Asserts, by inspection of the `@landfall/signals` public surface, that:
//   (SC-004, FR-007/FR-022) no mutating operation is reachable — no exported
//   value / prototype member / advertised plugin operation carries a
//   Put/Post/Write/Update/Delete/Create-style mutation verb; and
//   (SC-005, FR-008) a caller cannot obtain source credentials — the registry
//   and plugins expose no credential accessor, and the RAW result envelopes they
//   return carry no credential material. Credentials live only in private plugin
//   fields (owned by the credential-proxy), never on the typed surface a caller
//   (incl. feature 003's sandbox) uses.
//
// This spec needs no containers: it uses graceful degradation (dead endpoints)
// so `invoke()` returns a `RawResult` without any network dependency.

import * as signals from '@landfall/signals';
import {
  CloudWatchPlugin,
  DatadogPlugin,
  CoralogixPlugin,
  AzureMonitorPlugin,
  GcpMonitoringPlugin,
  PluginRegistry,
  createPluginRegistry,
  type TenantContext,
} from '@landfall/signals';

/** Verb fragments that would indicate a mutating (write) operation. */
const MUTATION_VERB = /(put|post|write|update|delete|remove|create|mutat)/i;
// `createPluginRegistry` is a composition factory, not a data mutation — allow it.
const ALLOWED_FACTORY = new Set(['createPluginRegistry']);

const SENTINEL_SECRET = 'SENTINEL-aws-secret-key';
const SENTINEL_DD_KEY = 'SENTINEL-datadog-api-key';
const SENTINEL_CX_KEY = 'SENTINEL-coralogix-api-key';
// epic #275
const SENTINEL_AZURE_TOKEN = 'SENTINEL-azure-bearer-token';
const SENTINEL_GCP_TOKEN = 'SENTINEL-gcp-bearer-token';

const ctx: TenantContext = { tenantId: 't', actorId: 'u' };

function prototypeMemberNames(ctor: new (...args: never[]) => unknown): string[] {
  return Object.getOwnPropertyNames(ctor.prototype).filter(
    (n) => n !== 'constructor',
  );
}

function buildRegistry(): PluginRegistry {
  return createPluginRegistry({
    aws: {
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      accessKeyId: 'id',
      secretAccessKey: SENTINEL_SECRET,
    },
    datadog: {
      apiBase: 'http://127.0.0.1:1',
      apiKey: SENTINEL_DD_KEY,
      appKey: 'app',
    },
    coralogix: {
      apiBase: 'http://127.0.0.1:1',
      apiKey: SENTINEL_CX_KEY,
    },
    // epic #275 (research.md R9/T018)
    azure: {
      accessToken: SENTINEL_AZURE_TOKEN,
      armBase: 'http://127.0.0.1:1',
    },
    gcp: {
      accessToken: SENTINEL_GCP_TOKEN,
      projectId: 'proj-1',
      monitoringBase: 'http://127.0.0.1:1',
      loggingBase: 'http://127.0.0.1:1',
    },
  });
}

describe('signals: read-only surface + credential proxy (feature 002 US2)', () => {
  it('exposes no mutating operation in its exported values', () => {
    const mutating = Object.keys(signals).filter(
      (name) => MUTATION_VERB.test(name) && !ALLOWED_FACTORY.has(name),
    );
    expect(mutating).toEqual([]);
  });

  it('exposes only read members on the registry + plugins', () => {
    for (const ctor of [PluginRegistry, CloudWatchPlugin, DatadogPlugin, CoralogixPlugin, AzureMonitorPlugin, GcpMonitoringPlugin]) {
      const mutating = prototypeMemberNames(
        ctor as unknown as new (...args: never[]) => unknown,
      ).filter((n) => MUTATION_VERB.test(n));
      expect(mutating).toEqual([]);
    }

    // The read contract is present on the registry.
    for (const method of ['list', 'get', 'invoke'] as const) {
      expect(typeof PluginRegistry.prototype[method]).toBe('function');
    }
  });

  it('advertises only read operations across every connected plugin', () => {
    const registry = buildRegistry();
    for (const { operations } of registry.list()) {
      expect(operations.length).toBeGreaterThan(0);
      for (const op of operations) {
        expect(op.operation).not.toMatch(MUTATION_VERB);
      }
    }
  });

  it('does not expose a credential accessor on the registry or plugins', () => {
    const registry = buildRegistry();

    const surface = registry as unknown as Record<string, unknown>;
    expect(surface['credentials']).toBeUndefined();
    expect(surface['config']).toBeUndefined();
    expect(surface['getCredentials']).toBeUndefined();

    for (const { source } of registry.list()) {
      const plugin = registry.get(source);
      expect(plugin).toBeDefined();
      const p = plugin as unknown as Record<string, unknown>;
      // No credential accessor on the typed plugin surface.
      expect(p['credentials']).toBeUndefined();
      expect(p['getCredentials']).toBeUndefined();
      expect(p['config']).toBeUndefined();
      // Only the read contract is public.
      expect(typeof plugin!.invoke).toBe('function');
      expect(typeof plugin!.operations).toBe('function');
    }
  });

  it('returns RAW envelopes that degrade gracefully and leak no credentials', async () => {
    const registry = buildRegistry();

    const cwResult = await registry.invoke(
      'cloudwatch',
      'getMetricStatistics',
      {
        Namespace: 'AWS/CloudFront',
        MetricName: '5xx',
        StartTime: new Date(Date.now() - 60_000).toISOString(),
        EndTime: new Date().toISOString(),
        Period: 60,
        Statistics: ['Average'],
      },
      ctx,
    );
    const ddResult = await registry.invoke(
      'datadog',
      'queryMetrics',
      { from: 1, to: 2, query: 'avg:x{*}' },
      ctx,
    );
    const cxResult = await registry.invoke(
      'coralogix',
      'query',
      { query: 'source logs' },
      ctx,
    );
    // epic #275 (research.md R9/T018)
    const azResult = await registry.invoke('azure-monitor', 'discover', { resourceUri: '/x' }, ctx);
    const gcpResult = await registry.invoke('gcp-monitoring', 'discover', {}, ctx);

    // Dead endpoints → graceful degradation (no throw), and no secret in the
    // serialized envelope a caller receives.
    for (const result of [cwResult, ddResult, cxResult, azResult, gcpResult]) {
      expect(result.partial).toBe(true);
      expect(typeof result.error).toBe('string');
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(SENTINEL_SECRET);
      expect(serialized).not.toContain(SENTINEL_DD_KEY);
      expect(serialized).not.toContain(SENTINEL_CX_KEY);
      expect(serialized).not.toContain(SENTINEL_AZURE_TOKEN);
      expect(serialized).not.toContain(SENTINEL_GCP_TOKEN);
    }
  });
});
