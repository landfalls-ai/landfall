// source-factories.spec.ts — pluggable-core US4 (research R16, review F22): both
// per-source chains are gone, and the one list of sources cannot drift.
//
//   * `tenant-credential-resolver.ts` names NO source: it is a lookup over the factory
//     registry. Likewise `libs/signals/src/proxy/proxy.ts` no longer constructs a plugin.
//   * `TenantSignalsModule` registers the same twelve factories `@landfall/signals` ships
//     as its defaults (the list `createPluginRegistry` iterates), so a source registered
//     in one place is registered in the other.
//   * The generic MCP source is mapped provider ↔ source like every other source.
//
// 20260906-204144-data-source-sdk, rebased onto this: the remote and fake sources join
// the same list, at the end (registration order is preserved, never reordered).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDefaultSourceFactoryRegistry, createPluginRegistry, MCP_SOURCE } from '@landfall/signals';
import { buildSourceFactoryRegistry } from './tenant-signals.module';
import { INTEGRATION_TO_SOURCE, SOURCE_TO_INTEGRATION, sourcesForIntegration } from './tenant-credential-resolver';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('pluggable-core US4 — telemetry sources are factories, not per-source chains', () => {
  it('the module registers exactly the factories the lib ships, in the same order', () => {
    const module = buildSourceFactoryRegistry().list().map((f) => f.sourceId);
    const defaults = createDefaultSourceFactoryRegistry().list().map((f) => f.sourceId);
    expect(module).toEqual(defaults);
    expect(module).toEqual([
      'cloudwatch',
      // 627-aws-security-signals: grouped with cloudwatch — all four share the 'aws' integration.
      'guardduty',
      'securityhub',
      'wafv2',
      'datadog',
      'coralogix',
      // epic #275
      'azure-monitor',
      'gcp-monitoring',
      'github',
      'sentry',
      'prometheus',
      'loki',
      'grafana',
      'buzz',
      MCP_SOURCE,
      'remote',
      'fake',
      // specs/20260825-vendor-status-watch: registered last, no credential (research.md R3).
      'vendor-status',
      // 641-cortex-xdr-integration (epic #641): appended last, its own dedicated connection.
      'cortex-xdr',
      // specs/20261003-020000-k8s-cluster-agent: a cluster read through its agent, involvement-gated.
      'kubernetes',
      'mysql',
    ]);
  });

  it('the provider ↔ source map is derived from the factories and covers the MCP source', () => {
    expect(SOURCE_TO_INTEGRATION).toEqual(createDefaultSourceFactoryRegistry().sourceToIntegration());
    expect(SOURCE_TO_INTEGRATION[MCP_SOURCE]).toBe('mcp-server');
    expect(INTEGRATION_TO_SOURCE['mcp-server']).toBe(MCP_SOURCE);
    expect(SOURCE_TO_INTEGRATION.cloudwatch).toBe('aws');
    // 627-aws-security-signals: all three new sources also read the 'aws' integration.
    expect(SOURCE_TO_INTEGRATION.guardduty).toBe('aws');
    expect(SOURCE_TO_INTEGRATION.securityhub).toBe('aws');
    expect(SOURCE_TO_INTEGRATION.wafv2).toBe('aws');
    // 20260906-204144-data-source-sdk: the remote source's integration id and the
    // dev-only fake source, derived the same way as every other entry.
    expect(SOURCE_TO_INTEGRATION.remote).toBe('remote-source');
    expect(SOURCE_TO_INTEGRATION.fake).toBe('fake');
    // 641-cortex-xdr-integration: its own dedicated connection, 1:1 source:integration.
    expect(SOURCE_TO_INTEGRATION['cortex-xdr']).toBe('cortex-xdr');
  });

  // 627-aws-security-signals, senior design review M1: the regression this map's whole
  // redesign exists to prevent. `INTEGRATION_TO_SOURCE.aws` MUST stay pinned to
  // 'cloudwatch' — the pre-existing, single-source behavior every deployed AWS
  // widget/workflow already depends on — regardless of registration order.
  // `sourcesForIntegration('aws')` is the one-to-many accessor a caller needing every
  // AWS-backed source (e.g. the widget-data authorization check) must use instead. This
  // is the FINAL, post-registration form of this assertion (M3) — proving the exact
  // scenario the senior design review's M1 finding warned would silently break.
  it("INTEGRATION_TO_SOURCE pins 'aws' to its primary source, never an artifact of registration order", () => {
    expect(INTEGRATION_TO_SOURCE.aws).toBe('cloudwatch');
    expect(sourcesForIntegration('aws').sort()).toEqual(['cloudwatch', 'guardduty', 'securityhub', 'wafv2']);
  });

  it('the resolver and the proxy name no source: both are lookups over the registry', () => {
    const resolver = read('tenant-credential-resolver.ts')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
      .join('\n');
    expect(resolver).not.toMatch(/source === '/);
    expect(resolver).not.toMatch(/createPluginRegistry\(/);
    expect(resolver).toMatch(/factories\.get\(source\)/);
    expect(resolver).toMatch(/\.buildFrom\(/);

    const proxy = read('../../../../libs/signals/src/proxy/proxy.ts')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
      .join('\n');
    expect(proxy).not.toMatch(/new \w+Plugin\(/);
    expect(proxy).toMatch(/factories\.list\(\)/);
  });

  it('createPluginRegistry still serves only what is configured, via the factories', () => {
    expect(createPluginRegistry({}).list()).toEqual([]);
    const registry = createPluginRegistry({
      grafana: { baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' },
      mcp: { url: 'http://127.0.0.1:1/mcp' },
    });
    expect(registry.list().map((p) => p.source).sort()).toEqual(['grafana', MCP_SOURCE]);
    // The MCP plugin advertises nothing until discovery has run — never a guessed tool.
    expect(registry.list().find((p) => p.source === MCP_SOURCE)!.operations).toEqual([]);
  });

  it('a duplicate source id is a boot-time error, never a silent replacement', () => {
    const registry = buildSourceFactoryRegistry();
    expect(() => registry.register(createDefaultSourceFactoryRegistry().get('grafana')!)).toThrow(/already registered/);
  });
});
