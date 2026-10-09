// sandbox-worker-widget-executor.ts — WIDGET_EXECUTOR=sandbox-worker
// (pluggable-core T060, research.md R13): the HTTP client side of the two
// routes `apps/sandbox-worker/src/sandbox/sandbox.controller.ts` serves.
//
//   POST {SANDBOX_WORKER_URL}/sandbox/publish   → 200 { moduleId } | 422 rejected
//   POST {SANDBOX_WORKER_URL}/sandbox/render    → 200 ExecutionResult | 404 not-found
//   GET  {SANDBOX_WORKER_URL}/sandbox/info      → health
//
// Both POSTs carry `Authorization: Bearer <SANDBOX_WORKER_TOKEN>` (core-api →
// worker; the opposite direction from the per-render capability token, which
// rides the render body as `capabilityToken` and is what the worker presents
// back to core-api's `widget-data` endpoint).
//
// Error mapping, so `DashboardsEngine` sees the port's typed errors and never a
// raw status: 422 → WidgetExecutorRejectedError; 404 → WidgetExecutorNotFoundError
// (the worker has restarted, or was never given this module — the engine
// republishes from its own registry and retries once); anything else — a
// refused connection, 403 (token mismatch), 5xx — is WidgetExecutorUnavailableError.
//
// `publish` is given the compiled publication by the engine. When a caller hands
// a manifest without its bytes, the artifact is read from core-api's own
// registry, which is where `buildModule` stored it. Global `fetch` (Node 18+),
// injectable for tests.
import {
  DEFAULT_LIMITS,
  encodePublication,
  WidgetExecutorNotFoundError,
  WidgetExecutorRejectedError,
  WidgetExecutorUnavailableError,
  type ExecutionResult,
  type ModulePublication,
  type ModuleRegistry,
  type RenderOptions,
  type RenderRequest,
  type WidgetExecutor,
  type WidgetExecutorCapabilities,
  type WidgetExecutorName,
  type WidgetExecutorPublishResponse,
  type WidgetExecutorRenderBody,
} from '@landfall/dashboard-engine';

export interface SandboxWorkerWidgetExecutorOptions {
  /** `SANDBOX_WORKER_URL`, e.g. http://sandbox-worker:3005 (a trailing slash is tolerated). */
  baseUrl: string;
  /** `SANDBOX_WORKER_TOKEN`, presented as a bearer on publish/render. */
  token: string;
  /** Where artifact bytes come from for a publication that arrives without them. */
  artifacts?: Pick<ModuleRegistry, 'getArtifact'>;
  fetchImpl?: typeof fetch;
  /** Per-call ceiling. A render is bounded by the worker's own wall clock; this
   * only guards against a worker that accepted the connection and went silent. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export class SandboxWorkerWidgetExecutor implements WidgetExecutor {
  readonly name: WidgetExecutorName = 'sandbox-worker';
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: SandboxWorkerWidgetExecutorOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  capabilities(): WidgetExecutorCapabilities {
    return { isolation: 'worker', wallMs: DEFAULT_LIMITS.wallMs };
  }

  async publish(publication: ModulePublication): Promise<{ moduleId: string }> {
    const { moduleId } = publication.manifest;
    const artifact = publication.artifact?.length ? publication.artifact : this.opts.artifacts?.getArtifact(moduleId);
    if (!artifact) {
      throw new WidgetExecutorRejectedError(`${moduleId}: no artifact bytes to publish`);
    }
    const res = await this.post('/sandbox/publish', encodePublication({ manifest: publication.manifest, artifact }));
    if (res.status === 422) {
      const body = await this.json<{ message?: string }>(res);
      throw new WidgetExecutorRejectedError(body?.message ?? `sandbox worker rejected module ${moduleId}`);
    }
    if (!res.ok) throw this.unavailable('POST /sandbox/publish', res.status);
    const body = await this.json<WidgetExecutorPublishResponse>(res);
    return { moduleId: body?.moduleId ?? moduleId };
  }

  async render(request: RenderRequest, options?: RenderOptions): Promise<ExecutionResult> {
    const body: WidgetExecutorRenderBody = {
      ...request,
      ...(options?.capabilityToken ? { capabilityToken: options.capabilityToken } : {}),
    };
    const res = await this.post('/sandbox/render', body);
    if (res.status === 404) throw new WidgetExecutorNotFoundError(request.moduleId);
    if (!res.ok) throw this.unavailable('POST /sandbox/render', res.status);
    const result = await this.json<ExecutionResult>(res);
    if (!result || typeof result !== 'object' || !('outcome' in result)) {
      throw new WidgetExecutorUnavailableError('sandbox worker returned a malformed ExecutionResult');
    }
    return result;
  }

  async health(): Promise<{ ok: boolean }> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/sandbox/info`, { method: 'GET', signal: AbortSignal.timeout(this.timeoutMs) });
      return { ok: res.ok };
    } catch {
      return { ok: false };
    }
  }

  private async post(path: string, body: unknown): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.opts.token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new WidgetExecutorUnavailableError(`sandbox worker unreachable (${path}): ${(e as Error).message}`, e);
    }
  }

  private async json<T>(res: Response): Promise<T | undefined> {
    try {
      return (await res.json()) as T;
    } catch {
      return undefined;
    }
  }

  private unavailable(what: string, status: number): WidgetExecutorUnavailableError {
    const hint = status === 401 || status === 403 ? ' (SANDBOX_WORKER_TOKEN mismatch?)' : '';
    return new WidgetExecutorUnavailableError(`sandbox worker responded ${status} on ${what}${hint}`);
  }
}
