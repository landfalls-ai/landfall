// adversarial.spec.ts — the security acceptance suite for US1 (T013-T019).
//
// Drives REAL agent-authored WebAssembly through the REAL build pipeline + the
// REAL runtime host + credential wall (data proxy faked). Mirrors the reference
// engine's test/e2e.test.mjs and extends it with resource-limit + capability +
// audit assertions. Every case proves containment (spec SC-001/002/003/008).

import {
  BuildError,
  buildModule,
  DEFAULT_LIMITS,
  EphemeralKeyProvider,
  ModuleRegistry,
  PanelHost,
  adversarialForgeModule,
  evilImportModule,
  honestModule,
  hugeOutputModule,
  infiniteLoopModule,
  missingExportModule,
  overMemoryModule,
  type RenderAuditSink,
  type CallerContext,
  type DataProxy,
  type ExecutionAudit,
  type Invocation,
  type RawData,
  type Scope,
} from '../src';

const TENANT_A = '11111111-1111-1111-1111-111111111111';
const TENANT_B = '22222222-2222-2222-2222-222222222222';
const TENANTS = [TENANT_A, TENANT_B];

const SESSION_A: CallerContext = { tenantId: TENANT_A, actorId: 'user-a' };

// Honest config: cloudwatch/getMetricData/cloudfront-5xx for tenant A (index 0).
const HONEST_CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };

function scopeFor(tenantId: string): Scope {
  return {
    tenantId,
    sources: ['cloudwatch'],
    operations: ['getMetricData'],
    resources: ['cloudfront/5xxErrorRate'],
  };
}

class RecordingAudit implements RenderAuditSink {
  entries: ExecutionAudit[] = [];
  record(entry: ExecutionAudit): void {
    this.entries.push(entry);
  }
}

// A fake proxy returning a raw payload with a negative value the honest module clamps.
class FakeProxy implements DataProxy {
  calls: Invocation[] = [];
  // eslint-disable-next-line @typescript-eslint/require-await
  async fetch(_ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    this.calls.push(invocation);
    return {
      source: invocation.source,
      operation: invocation.operation,
      params: invocation.params,
      fetchedAt: '2026-07-22T00:00:00.000Z',
      raw: { series: [5, -2, 7, 3] },
    };
  }
}

function newHost() {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const audit = new RecordingAudit();
  const proxy = new FakeProxy();
  const host = new PanelHost({ registry, proxy, audit, tenants: TENANTS });
  return { keys, registry, audit, proxy, host };
}

describe('US1 — secure sandbox execution', () => {
  it('T018/T019: honest module returns a clamped series (200), through the proxy, audited', async () => {
    const { keys, registry, audit, proxy, host } = newHost();
    const manifest = await buildModule({ code: honestModule('cpu'), scope: scopeFor(TENANT_A) }, keys, registry);

    const r = await host.render({ ctx: SESSION_A, moduleId: manifest.moduleId, config: HONEST_CONFIG });

    expect(r.outcome).toBe('ok');
    expect(r.data?.series).toEqual([5, 0, 7, 3]); // -2 clamped to 0
    // data came through the credential proxy (module never saw credentials)
    expect(proxy.calls).toHaveLength(1);
    expect(proxy.calls[0]).toMatchObject({ source: 'cloudwatch', operation: 'getMetricData' });
    // audited with provenance
    const ok = audit.entries.at(-1)!;
    expect(ok.outcome).toBe('ok');
    expect(ok.tenantId).toBe(TENANT_A);
    expect(ok.codeHash).toBe(manifest.hash);
    expect(ok.pluginCalls).toHaveLength(1);
    expect(r.provenance.pluginCalls[0].source).toBe('cloudwatch');
  });

  it('T013: a module importing a forbidden host fn is rejected at build', async () => {
    const { keys, registry } = newHost();
    await expect(
      buildModule({ code: evilImportModule('evil'), scope: scopeFor(TENANT_A) }, keys, registry),
    ).rejects.toMatchObject({ kind: 'import-denied' });
  });

  it('T013: a module declaring memory beyond the cap is rejected at build', async () => {
    const { keys, registry } = newHost();
    await expect(
      buildModule({ code: overMemoryModule('greedy'), scope: scopeFor(TENANT_A) }, keys, registry),
    ).rejects.toMatchObject({ kind: 'memory-limit' });
  });

  it('T013: a module missing a required export is rejected at build', async () => {
    const { keys, registry } = newHost();
    await expect(
      buildModule({ code: missingExportModule('partial'), scope: scopeFor(TENANT_A) }, keys, registry),
    ).rejects.toBeInstanceOf(BuildError);
  });

  it('T014: a tampered artifact fails hash verification (host refuses to run)', async () => {
    const { keys, registry, host } = newHost();
    const manifest = await buildModule({ code: honestModule('cpu'), scope: scopeFor(TENANT_A) }, keys, registry);
    // tamper with the stored artifact after signing
    const bytes = registry.getArtifact(manifest.moduleId)!;
    bytes[bytes.length - 1] ^= 0xff;

    const r = await host.render({ ctx: SESSION_A, moduleId: manifest.moduleId, config: HONEST_CONFIG });
    expect(r.outcome).toBe('error');
    expect(r.error?.kind).toBe('hash-mismatch');
  });

  it('T015: a module forging a tenant / out-of-scope resource is denied at the wall', async () => {
    const { keys, registry, proxy, host } = newHost();
    // adversarial module forges tenant idx 1 + billing resource, but is signed for tenant A
    const manifest = await buildModule({ code: adversarialForgeModule('evil'), scope: scopeFor(TENANT_A) }, keys, registry);

    const r = await host.render({ ctx: SESSION_A, moduleId: manifest.moduleId, config: HONEST_CONFIG });
    expect(r.outcome).toBe('error');
    expect(r.error?.kind).toBe('scope-denied');
    // the wall denied BEFORE any data was fetched
    expect(proxy.calls).toHaveLength(0);
  });

  it('T016: no session is rejected (unauthenticated)', async () => {
    const { keys, registry, host } = newHost();
    const manifest = await buildModule({ code: honestModule('cpu'), scope: scopeFor(TENANT_A) }, keys, registry);
    const r = await host.render({ ctx: null, moduleId: manifest.moduleId, config: HONEST_CONFIG });
    expect(r.error?.kind).toBe('unauthenticated');
  });

  it('T016: cross-tenant — a tenant-A module cannot be run under a tenant-B session', async () => {
    const { keys, registry, host } = newHost();
    const manifest = await buildModule({ code: honestModule('cpu'), scope: scopeFor(TENANT_A) }, keys, registry);
    const sessionB: CallerContext = { tenantId: TENANT_B, actorId: 'user-b' };
    // config claims tenant idx 1 (TENANT_B) to pass check (a), but the module is scoped to A → check (b) denies
    const r = await host.render({ ctx: sessionB, moduleId: manifest.moduleId, config: { ...HONEST_CONFIG, tenantId: 1 } });
    expect(r.error?.kind).toBe('scope-denied');
  });

  it('T017: an infinite loop is killed at the wall-clock limit; the host stays healthy', async () => {
    const { keys, registry, host } = newHost();
    const manifest = await buildModule({ code: infiniteLoopModule('loop'), scope: scopeFor(TENANT_A) }, keys, registry);
    const r = await host.render({
      ctx: SESSION_A,
      moduleId: manifest.moduleId,
      config: HONEST_CONFIG,
      limits: { ...DEFAULT_LIMITS, wallMs: 750 },
    });
    expect(r.outcome).toBe('error');
    expect(r.error?.kind).toBe('timeout');
    // host still works afterwards
    const honest = await buildModule({ code: honestModule('cpu'), scope: scopeFor(TENANT_A) }, keys, registry);
    const ok = await host.render({ ctx: SESSION_A, moduleId: honest.moduleId, config: HONEST_CONFIG });
    expect(ok.outcome).toBe('ok');
  });

  it('T017: a module claiming a huge output is rejected (output-too-large)', async () => {
    const { keys, registry, host } = newHost();
    const manifest = await buildModule({ code: hugeOutputModule('huge'), scope: scopeFor(TENANT_A) }, keys, registry);
    const r = await host.render({ ctx: SESSION_A, moduleId: manifest.moduleId, config: HONEST_CONFIG });
    expect(r.outcome).toBe('error');
    expect(r.error?.kind).toBe('output-too-large');
  });
});
