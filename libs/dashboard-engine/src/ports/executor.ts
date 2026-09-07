// executor.ts — the WidgetExecutor port (pluggable-core T058, contracts/phase-1-ports.md,
// research.md R13, contracts/plugin-contract.md).
//
// WHERE widget code runs is a deployment choice, not a code path: `inprocess` is
// today's PanelHost inside core-api, `sandbox-worker` is the separate worker
// process reached over HTTP, `memory` is the test double. core-api compiles and
// signs modules (codegen stays where the agent is); an executor receives the
// compiled module (`publish`) and runs it (`render`). This file is pure: no
// `@nestjs/*` import, so the port can be implemented anywhere.
//
// Engine type mapping (the names the contract uses are the engine's own):
//   - `ModuleManifest`  → manifest/manifest.ts (the signed manifest, body + `sig`)
//   - `RenderRequest`   → host/host.ts (PanelHost.render's argument)
//   - `ExecutionResult` → execution/types.ts (PanelHost.render's result)
//   - `DescriptorConfig`→ execution/types.ts (the four descriptor slots on a request)
// One deviation from the contract prose, recorded here: `publish` takes a
// `ModulePublication` (`{ manifest, artifact }`), not a bare `ModuleManifest`. The
// engine's registry stores artifact bytes next to the manifest (`ModuleRegistry.put`)
// and the host verifies `sha256(artifact) === manifest.hash` before every run; a
// manifest without its artifact cannot be executed by anyone, so the port carries
// what the engine really needs.

import type { ModulePublication } from '../build-pipeline/build-pipeline';
import type { ExecutionResult } from '../execution/types';
import type { RenderRequest } from '../host/host';
import type { ModuleManifest } from '../manifest/manifest';

export type WidgetExecutorName = 'inprocess' | 'sandbox-worker' | 'memory';

export interface WidgetExecutorCapabilities {
  /** `in-process`: worker threads inside the calling process (real timeout kill, no VM
   * boundary); `worker`: a separate sandbox-worker process. No microVM claim (R13). */
  isolation: 'in-process' | 'worker';
  /** Wall-clock budget per WASM phase the executor enforces by default. */
  wallMs: number;
}

/** Per-render options that are not part of the engine's `RenderRequest`. */
export interface RenderOptions {
  /**
   * Feature 046: the capability token minted by core-api for THIS render, which the
   * sandbox worker presents to core-api's `widget-data` endpoint. Unused by the
   * in-process executors (their proxy already runs inside core-api). Never stored.
   */
  capabilityToken?: string;
}

export interface WidgetExecutor {
  readonly name: WidgetExecutorName;
  capabilities(): WidgetExecutorCapabilities;
  /** Accept a compiled, signed module so it can be rendered by `moduleId`. */
  publish(publication: ModulePublication): Promise<{ moduleId: string }>;
  /** Run a published module. Rejects with `WidgetExecutorNotFoundError` for an
   * unknown `moduleId` and `WidgetExecutorUnavailableError` when the executor cannot
   * be reached; every other outcome is an `ExecutionResult` (the host never throws). */
  render(request: RenderRequest, options?: RenderOptions): Promise<ExecutionResult>;
  health(): Promise<{ ok: boolean }>;
}

export const WIDGET_EXECUTOR = Symbol('WIDGET_EXECUTOR');

/** The executor cannot be reached or refused to serve (worker down, bad token, 5xx). */
export class WidgetExecutorUnavailableError extends Error {
  readonly code = 'WidgetExecutorUnavailable';
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = 'WidgetExecutorUnavailableError';
  }
}

/** `render` was asked for a `moduleId` this executor has not been given via `publish`. */
export class WidgetExecutorNotFoundError extends Error {
  readonly code = 'WidgetExecutorNotFound';
  constructor(readonly moduleId: string) {
    super(`module ${moduleId} is not published on this executor`);
    this.name = 'WidgetExecutorNotFoundError';
  }
}

/** `publish` was given a publication that fails the engine's build-time checks
 * (hash mismatch, forbidden import, missing export, unbounded memory). */
export class WidgetExecutorRejectedError extends Error {
  readonly code = 'WidgetExecutorRejected';
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = 'WidgetExecutorRejectedError';
  }
}

// ---------------------------------------------------------------------------
// Wire shapes shared by the sandbox worker's routes and core-api's HTTP client
// (T059 / T060). JSON cannot carry a Uint8Array, so the artifact travels base64.
// ---------------------------------------------------------------------------

/** `POST /sandbox/publish` body. */
export interface WidgetExecutorPublishBody {
  manifest: ModuleManifest;
  /** base64-encoded wasm artifact; `sha256(decode(artifact)) === manifest.hash`. */
  artifact: string;
}

/** `POST /sandbox/publish` response. */
export interface WidgetExecutorPublishResponse {
  moduleId: string;
}

/** `POST /sandbox/render` body: the engine's `RenderRequest` plus the per-render
 * capability token (feature 046). The worker strips the token before rendering. */
export type WidgetExecutorRenderBody = RenderRequest & RenderOptions;

export function encodePublication(publication: ModulePublication): WidgetExecutorPublishBody {
  return { manifest: publication.manifest, artifact: Buffer.from(publication.artifact).toString('base64') };
}

export function decodePublication(body: WidgetExecutorPublishBody): ModulePublication {
  return { manifest: body.manifest, artifact: new Uint8Array(Buffer.from(body.artifact, 'base64')) };
}
