// executor-conformance.ts — the executor-agnostic WidgetExecutor conformance suite
// (pluggable-core T061, contracts/plugin-contract.md §7, contracts/phase-1-ports.md).
//
// One `it()` per behaviour; assertions are relative to what the harness supplies
// (never an absolute moduleId or hash). Runs against `InMemoryWidgetExecutor` in
// this library's own Jest project and against `InProcessWidgetExecutor` /
// `SandboxWorkerWidgetExecutor` from core-api's integration project via the same
// `runWidgetExecutorConformance(getHarness)` entry point.
//
// Not re-exported from the package barrel (it uses Jest globals, and the barrel is
// compiled into apps without jest types); specs import this file by path.
import type { ModulePublication } from '../src/build-pipeline/build-pipeline';
import type { RenderRequest } from '../src/host/host';
import { WidgetExecutorNotFoundError, WidgetExecutorRejectedError, type WidgetExecutor } from '../src/ports/executor';

export interface WidgetExecutorConformanceHarness {
  readonly executor: WidgetExecutor;
  /** A fresh, valid, compiled+signed module (a NEW one per call, so publish tests
   * never collide). How it is built is the harness's business (the engine's own
   * `buildModule` over a scratch registry is the usual way). */
  sampleManifest(): Promise<ModulePublication> | ModulePublication;
  /** A render request the executor should accept for a module `sampleManifest()`
   * produced: a verified session for the module's signed tenant and a descriptor
   * within its signed scope. */
  sampleRequest(moduleId: string): Promise<RenderRequest> | RenderRequest;
}

export function runWidgetExecutorConformance(
  getHarness: () => Promise<WidgetExecutorConformanceHarness> | WidgetExecutorConformanceHarness,
): void {
  const harness = async (): Promise<WidgetExecutorConformanceHarness> => getHarness();

  describe('WidgetExecutor conformance', () => {
    it('declares a name and capabilities within the contract vocabulary', async () => {
      const { executor } = await harness();
      expect(['inprocess', 'sandbox-worker', 'memory']).toContain(executor.name);
      const caps = executor.capabilities();
      expect(['in-process', 'worker']).toContain(caps.isolation);
      expect(typeof caps.wallMs).toBe('number');
      expect(caps.wallMs).toBeGreaterThan(0);
    });

    it('health() resolves { ok: true }', async () => {
      const { executor } = await harness();
      await expect(executor.health()).resolves.toEqual({ ok: true });
    });

    it('publish() returns the moduleId of the manifest it was given', async () => {
      const { executor, sampleManifest } = await harness();
      const publication = await sampleManifest();
      const out = await executor.publish(publication);
      expect(out.moduleId).toBe(publication.manifest.moduleId);
    });

    it('publish() is idempotent for the same publication', async () => {
      const { executor, sampleManifest } = await harness();
      const publication = await sampleManifest();
      const first = await executor.publish(publication);
      const second = await executor.publish(publication);
      expect(second).toEqual(first);
    });

    it('publish() rejects a publication whose artifact does not match its manifest hash', async () => {
      const { executor, sampleManifest } = await harness();
      const publication = await sampleManifest();
      const tampered = new Uint8Array(publication.artifact);
      tampered[tampered.length - 1] ^= 0xff;
      await expect(executor.publish({ manifest: publication.manifest, artifact: tampered })).rejects.toBeInstanceOf(
        WidgetExecutorRejectedError,
      );
    });

    it('render() of a published module returns an ExecutionResult of the expected shape', async () => {
      const { executor, sampleManifest, sampleRequest } = await harness();
      const publication = await sampleManifest();
      const { moduleId } = await executor.publish(publication);
      const result = await executor.render(await sampleRequest(moduleId));

      expect(['ok', 'error']).toContain(result.outcome);
      expect(result.provenance.moduleId).toBe(moduleId);
      expect(result.provenance.hash).toBe(publication.manifest.hash);
      expect(Array.isArray(result.provenance.pluginCalls)).toBe(true);
      expect(typeof result.resourceUsage.wallMs).toBe('number');
      if (result.outcome === 'ok') {
        expect(result.data).toBeDefined();
        expect(Array.isArray(result.data?.series)).toBe(true);
      } else {
        expect(result.error).toBeDefined();
        expect(typeof result.error?.kind).toBe('string');
        expect(typeof result.error?.message).toBe('string');
      }
    });

    it('render() of a published module succeeds against the harness request (outcome ok)', async () => {
      const { executor, sampleManifest, sampleRequest } = await harness();
      const publication = await sampleManifest();
      const { moduleId } = await executor.publish(publication);
      const result = await executor.render(await sampleRequest(moduleId));
      expect(result.outcome).toBe('ok');
    });

    it('render() of an unknown moduleId rejects with WidgetExecutorNotFoundError', async () => {
      const { executor, sampleRequest } = await harness();
      const unknown = `mod_${Math.random().toString(16).slice(2, 14)}`;
      const request = await sampleRequest(unknown);
      await expect(executor.render(request)).rejects.toBeInstanceOf(WidgetExecutorNotFoundError);
    });

    it('render() without a verified session is an unauthenticated ExecutionResult, never a throw', async () => {
      const { executor, sampleManifest, sampleRequest } = await harness();
      const publication = await sampleManifest();
      const { moduleId } = await executor.publish(publication);
      const request = await sampleRequest(moduleId);
      const result = await executor.render({ ...request, ctx: null });
      expect(result.outcome).toBe('error');
      expect(result.error?.kind).toBe('unauthenticated');
    });
  });
}
