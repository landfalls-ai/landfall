// sc010-no-bespoke-wiring.spec.ts — feature 046, SC-010.
//
// SC-010 is the test that the DESIGN worked, not that a feature works:
//
//   "The five read paths the superseded approach missed — vetting/
//    verification.service.ts, diagnosis/chat-reaction.service.ts,
//    live-metrics/live-metrics.service.ts, incidents/watcher/watcher.service.ts,
//    and libs/dashboard-engine's data proxy — all resolve per-organization,
//    WITHOUT any of them having been individually threaded. If any needs bespoke
//    wiring, the design has not actually removed the duplication."
//
// So the assertion is not "these paths work". It is "these paths were NOT
// TOUCHED, and they became per-organization anyway" — which is only checkable
// structurally. A behavioural test would pass just as happily against five
// hand-threaded call sites, and would therefore not test SC-010 at all.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../..');

/** The five paths, named exactly as the spec names them. */
const SC010_PATHS = [
  'apps/core-api/src/vetting/verification.service.ts',
  'apps/core-api/src/diagnosis/chat-reaction.service.ts',
  'apps/core-api/src/live-metrics/live-metrics.service.ts',
  'apps/core-api/src/incidents/watcher/watcher.service.ts',
  'libs/dashboard-engine/src/proxy/signals-data-proxy.ts',
] as const;

const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf8');

/** Strip comments: prose describing the mechanism is not the mechanism. */
const code = (p: string) =>
  read(p)
    .split('\n')
    .filter((l) => {
      const t = l.trim();
      return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    })
    .join('\n');

describe('SC-010 — the five missed paths are per-organization with NO bespoke wiring', () => {
  it.each(SC010_PATHS)('%s never constructs a registry or reads a credential', (path) => {
    const src = code(path);
    // If any of these appeared, that path would be doing its own credential
    // resolution — the duplication the feature exists to remove.
    //
    // Note this does NOT forbid `AppConfigService` outright: chat-reaction reads
    // `config.chatReaction.enabled` and friends, which are feature flags. What
    // must be absent is a CREDENTIAL read.
    expect(src).not.toMatch(/createPluginRegistry/);
    expect(src).not.toMatch(/config\.(aws|datadog|demoSandbox)\b/);
    expect(src).not.toMatch(/SecretsBackend|secretRef|ConfigStore/);
    expect(src).not.toMatch(/TenantCredentialResolver/);
  });

  it.each(SC010_PATHS)('%s carries no per-path connection plumbing — it is handed a registry', (path) => {
    const src = code(path);
    // The superseded approach's shape: a flag threaded through every read path.
    expect(src).not.toMatch(/isSynthetic/);
    // And the shape a "fix" would take if the substitution had NOT worked:
    // each site resolving its own registry.
    expect(src).not.toMatch(/resolveRegistry|registryFor\s*\(/);
  });

  it.each(SC010_PATHS)('%s reaches the provider with a REAL tenant in context — which is what the substitution consumes', (path) => {
    const src = code(path);
    // Either it invokes the registry directly, or it goes through SignalsService
    // (a direct `.invoke`/`.resolveTenant`/`.resolveContext` call, OR the
    // established `buildLiveDataPorts(this.signals, tenant, incidentId)`
    // idiom `diagnosis.service.ts`'s own startRun() already uses — feature
    // 20260818-202035 (US1) brought chat-reaction.service.ts onto the SAME
    // idiom, replacing its own prior literal `this.signals.resolveTenant(...)`
    // call, which is why this pattern needed adding here). All carry a real,
    // per-tenant `TenantContext`; that argument is the whole mechanism.
    const invokesRegistry = /registry\.invoke\(/.test(src);
    const invokesViaSignals = /signals\.(invoke|resolveTenant|resolveContext)\(/.test(src);
    const invokesViaLiveDataPorts = /buildLiveDataPorts\(this\.signals/.test(src);
    expect(invokesRegistry || invokesViaSignals || invokesViaLiveDataPorts).toBe(true);
    expect(src).toMatch(/tenantId|resolveTenant|resolveContext|ctx\b/);
  });

  it('the four core-api paths inject the PluginRegistry token indirectly, via SignalsService', () => {
    for (const path of SC010_PATHS.slice(0, 4)) {
      expect(code(path)).toMatch(/SignalsService/);
    }
  });

  it('the dashboard-engine proxy still holds a plain PluginRegistry — unchanged, and now per-organization because of WHAT IS BOUND to that token', () => {
    const src = code('libs/dashboard-engine/src/proxy/signals-data-proxy.ts');
    expect(src).toMatch(/private readonly registry: PluginRegistry/);
    // It passes the caller's tenant straight through. That single argument is why
    // no edit was needed here at all.
    expect(src).toMatch(/tenantId:\s*ctx\.tenantId/);
  });
});

describe('SC-010 — and the registry they are handed is the per-tenant one', () => {
  it('every module that binds the PluginRegistry token binds the tenant-resolving implementation', () => {
    const bindings = [
      'apps/core-api/src/signals/tenant-signals.module.ts',
      'apps/core-api/src/signals/signals.module.ts',
      'apps/core-api/src/dashboards/dashboards.module.ts',
    ];
    // Exactly one module constructs the binding; the others import it. Before
    // this feature there were THREE independent bindings from global config,
    // which is why five paths could silently disagree about which AWS they read.
    const constructing = bindings.filter((b) => /provide:\s*PluginRegistry/.test(code(b)));
    expect(constructing).toEqual(['apps/core-api/src/signals/tenant-signals.module.ts']);
    expect(code(constructing[0])).toMatch(/useExisting:\s*TenantPluginRegistry/);
  });
});
