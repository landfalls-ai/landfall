// host.ts — the RUNTIME sandbox host + the credential wall. (Feature 003,
// T021/T022/T023/T024/T025.) Ports the reference engine's host.js + the BFF's
// scope check, adapted to Landfall (feature-002 proxy, server-side execution).
//
// One render cycle:
//   1. verify sha256(artifact) === signed manifest.hash  (refuse on mismatch)
//   2. run build_query in the sandbox (worker, timeout) → the module's descriptor
//      (which it MAY have forged)
//   3. THE CREDENTIAL WALL: derive tenant from the VERIFIED session (never the
//      descriptor); map the descriptor ids to (source, operation, resource);
//      default-deny anything outside the signed manifest scope
//   4. fetch RAW data through the feature-002 credential proxy (host-side; the
//      module has no network path)
//   5. run transform in the sandbox (worker, timeout, output cap) → widget data
//   6. audit the execution with full provenance

import { DESCRIPTOR_SLOTS } from '../abi/abi';
import { classifyRaw, extractSeriesSet, planWidget, shapeSeriesSet, type RawSeries } from '../widget-plan/widget-plan';
import type { WidgetType } from '../contracts/widget-contracts';
import type { ModuleRegistry } from '../registry/registry';
import { sha256 } from '../signing/signing';
import type { RenderAuditSink, CallerContext, DataProxy, RawData } from '../ports/ports';
import type { ExecutionResult, Limits, DescriptorConfig, Provenance, StructuredError } from '../execution/types';
import { DEFAULT_LIMITS } from '../execution/types';
import { TimeoutError } from './worker-runner';
import { InProcessIsolation, type IsolationRunner } from './isolation';

export interface PanelHostDeps {
  registry: ModuleRegistry;
  proxy: DataProxy;
  audit: RenderAuditSink;
  /** The trusted tenant vocabulary: descriptor tenant index -> tenantId. Host-owned. */
  tenants: string[];
  /** How untrusted phases are isolated. Defaults to in-process worker threads; production injects a microVM-backed runner (T026). */
  isolation?: IsolationRunner;
}

export interface RenderRequest {
  ctx: CallerContext | null;
  moduleId: string;
  incidentId?: string;
  widgetId?: string;
  config: DescriptorConfig;
  limits?: Limits;
  /** Feature 013: the widget type to shape the RAW payload for (raw-shape planner).
   * When omitted, the planner suggests a type from the detected shape. */
  widgetType?: WidgetType;
  /** Feature 20260904-130050: the bounded window this render reads. Host-resolved,
   * never from the module; the proxy writes it into the provider's own time params. */
  window?: { fromMs: number; toMs: number };
}

/** Extract a numeric array from a RAW provider payload (host owns raw->memory marshalling). */
export function extractValues(raw: unknown): number[] {
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) return raw as number[];
  if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.series) && r.series.every((v) => typeof v === 'number')) return r.series as number[];
    // CloudWatch GetMetricStatistics/GetMetricData datapoints — read the first
    // present statistic (Average/Sum/Maximum/Minimum) or a plain Value, sorted by
    // timestamp when present so the series is chronological.
    if (Array.isArray(r.Datapoints)) {
      const pts = r.Datapoints as Array<Record<string, unknown>>;
      const sorted = [...pts].sort((a, b) => tsMs(a.Timestamp) - tsMs(b.Timestamp));
      return sorted.map((d) => firstStat(d));
    }
  }
  return [];
}

function tsMs(t: unknown): number {
  if (t instanceof Date) return t.getTime();
  if (typeof t === 'string' || typeof t === 'number') return new Date(t).getTime();
  return 0;
}

function firstStat(d: Record<string, unknown>): number {
  for (const k of ['Average', 'Sum', 'Maximum', 'Minimum', 'Value']) {
    if (typeof d[k] === 'number') return d[k] as number;
  }
  return 0;
}

export class PanelHost {
  private readonly isolation: IsolationRunner;
  constructor(private readonly deps: PanelHostDeps) {
    this.isolation = deps.isolation ?? new InProcessIsolation();
  }

  async render(req: RenderRequest): Promise<ExecutionResult> {
    const started = Date.now();
    const limits = req.limits ?? DEFAULT_LIMITS;
    const baseProvenance: Provenance = { moduleId: req.moduleId, hash: '', pluginCalls: [] };
    const fail = (error: StructuredError, provenance = baseProvenance): ExecutionResult => {
      const wallMs = Date.now() - started;
      this.deps.audit.record({
        tenantId: req.ctx?.tenantId ?? 'anonymous',
        actorId: req.ctx?.actorId ?? 'anonymous',
        incidentId: req.incidentId,
        widgetId: req.widgetId,
        moduleId: req.moduleId,
        codeHash: provenance.hash,
        outcome: 'error',
        errorKind: error.kind,
        pluginCalls: provenance.pluginCalls,
        resourceUsage: { wallMs },
      });
      return { outcome: 'error', error, provenance, resourceUsage: { wallMs } };
    };

    // (0) authN: tenant comes from the verified session, never module input.
    if (!req.ctx) {
      return fail({ kind: 'unauthenticated', message: 'no verified session' });
    }
    const session = req.ctx;

    // (1) resolve signed manifest + verify artifact hash
    const manifest = this.deps.registry.getManifest(req.moduleId);
    if (!manifest) return fail({ kind: 'scope-denied', message: `unknown module ${req.moduleId}` });
    const artifact = this.deps.registry.getArtifact(req.moduleId);
    if (!artifact) return fail({ kind: 'scope-denied', message: `no artifact for ${req.moduleId}` });
    const actualHash = sha256(artifact);
    const provenance: Provenance = { moduleId: manifest.moduleId, hash: manifest.hash, pluginCalls: [] };
    if (actualHash !== manifest.hash) {
      return fail(
        { kind: 'hash-mismatch', message: 'artifact does not match signed manifest', detail: actualHash },
        provenance,
      );
    }

    // (2) build_query in the sandbox
    let descriptor: number[];
    try {
      const ids = [req.config.sourceId, req.config.operationId, req.config.resourceId, req.config.tenantId];
      const out = await this.isolation.runBuildQuery(artifact, ids, limits.wallMs);
      descriptor = out.descriptor;
    } catch (e) {
      const kind = e instanceof TimeoutError ? 'timeout' : 'runtime-throw';
      return fail({ kind, message: `build_query failed: ${(e as Error).message}` }, provenance);
    }
    if (descriptor.length < DESCRIPTOR_SLOTS) {
      return fail({ kind: 'runtime-throw', message: 'module produced a malformed descriptor' }, provenance);
    }

    // (3) THE CREDENTIAL WALL — default-deny.
    const claimedTenant = this.deps.tenants[descriptor[3]];
    // (a) the module forged a tenant different from the verified session
    if (claimedTenant !== session.tenantId) {
      return fail(
        { kind: 'scope-denied', message: 'cross-tenant read denied', detail: `module asked for "${claimedTenant}", session is "${session.tenantId}"` },
        provenance,
      );
    }
    // (b) the module is signed for a different tenant than the session
    if (manifest.scope.tenantId !== session.tenantId) {
      return fail(
        { kind: 'scope-denied', message: 'module not licensed for this tenant', detail: `scoped to "${manifest.scope.tenantId}"` },
        provenance,
      );
    }
    // Feature 013: resolve descriptor indices against THIS module's signed scope
    // arrays (per-run, dynamic) — NOT a global catalog. A run may be scoped to any
    // discovered resource; the module can only ever name an index within its own
    // signed scope, so an out-of-range (forged) index fails closed. This drops the
    // fixed RESOURCES enum while keeping the default-deny credential wall intact.
    const source = manifest.scope.sources[descriptor[0]];
    const operation = manifest.scope.operations[descriptor[1]];
    const resource = manifest.scope.resources[descriptor[2]];
    if (!source || !operation || !resource) {
      return fail(
        { kind: 'scope-denied', message: 'descriptor index outside signed scope', detail: `[${descriptor[0]},${descriptor[1]},${descriptor[2]}]` },
        provenance,
      );
    }

    // (4) fetch RAW data through the credential proxy (host-side). 20260904-130050:
    // the SIGNED query params ride along under the descriptor's resource, and the
    // host's window (never the module's) is handed to the proxy.
    let raw: RawData;
    try {
      raw = await this.deps.proxy.fetch(
        // The signed member account (multi-account management connections) rides the
        // context like the connection does — a read is executed under the account it
        // was signed for, or not at all.
        { ...session, ...(manifest.scope.query?.account ? { accountId: manifest.scope.query.account } : {}) },
        {
          source,
          operation,
          params: { ...(manifest.scope.query?.params ?? {}), resource },
          ...(req.window ? { window: req.window } : {}),
        },
      );
    } catch (e) {
      return fail({ kind: 'runtime-throw', message: `data fetch failed: ${(e as Error).message}` }, provenance);
    }
    provenance.pluginCalls.push({ source: raw.source, operation: raw.operation, fetchedAt: raw.fetchedAt, partial: raw.partial });
    if (raw.partial) {
      return fail({ kind: 'partial-data', message: raw.error ?? 'source unavailable' }, provenance);
    }
    // 20260904-130050: every timestamped series the provider returned, not just a
    // flat number list. The transform still runs over plain f64 arrays (ABI
    // unchanged) — once per series, in one isolated run.
    let seriesSet: RawSeries[];
    let values: number[];
    try {
      seriesSet = extractSeriesSet(raw.raw);
      values = seriesSet.length ? seriesSet[0].points.map((p) => p.v) : extractValues(raw.raw);
    } catch (e) {
      // Shaping the RAW is host code over an untrusted payload: it fails the render
      // structurally, never the caller (the host's own "never throw" rule).
      return fail({ kind: 'runtime-throw', message: `raw shape not understood: ${(e as Error).message}` }, provenance);
    }
    const totalIn = seriesSet.length ? seriesSet.reduce((n, s) => n + s.points.length, 0) : values.length;
    if (totalIn * 8 > limits.maxOutputBytes) {
      return fail({ kind: 'output-too-large', message: `input ${totalIn * 8}B exceeds ${limits.maxOutputBytes}B` }, provenance);
    }

    // (5) transform in the sandbox (output-capped)
    let produced: number[];
    let rawLen: number;
    let transformed: RawSeries[] = [];
    try {
      if (seriesSet.length > 1 || (seriesSet.length === 1 && seriesSet[0].points.length)) {
        const runner = this.isolation.runTransformMany
          ? this.isolation.runTransformMany(artifact, seriesSet.map((s) => s.points.map((p) => p.v)), limits.wallMs)
          : Promise.all(seriesSet.map((s) => this.isolation.runTransform(artifact, s.points.map((p) => p.v), limits.wallMs)));
        const outs = await runner;
        rawLen = outs.reduce((n, o) => n + o.rawLen, 0);
        transformed = seriesSet.map((s, i) => {
          const out = outs[i]?.produced ?? [];
          // A transform may shorten the series (rate drops the first point); the
          // produced values align to the TAIL of the timestamps.
          const ts = s.points.slice(s.points.length - out.length);
          return { ...s, points: out.map((v, j) => ({ t: ts[j]?.t ?? String(j), v })) };
        });
        produced = outs[0]?.produced ?? [];
      } else {
        const out = await this.isolation.runTransform(artifact, values, limits.wallMs);
        produced = out.produced;
        rawLen = out.rawLen;
      }
    } catch (e) {
      const kind = e instanceof TimeoutError ? 'timeout' : 'runtime-throw';
      return fail({ kind, message: `transform failed: ${(e as Error).message}` }, provenance);
    }
    if (rawLen * 8 > limits.maxOutputBytes) {
      return fail({ kind: 'output-too-large', message: `transform claimed ${rawLen} points` }, provenance);
    }

    // (6) success + audit
    const wallMs = Date.now() - started;
    this.deps.audit.record({
      tenantId: session.tenantId,
      actorId: session.actorId,
      incidentId: req.incidentId,
      widgetId: req.widgetId,
      moduleId: manifest.moduleId,
      codeHash: manifest.hash,
      outcome: 'ok',
      pluginCalls: provenance.pluginCalls,
      resourceUsage: { wallMs },
    });
    // (7) feature 013 — shape the RAW payload agnostically. Metric shapes keep the
    // transformed numeric `series`; NON-numeric shapes (logs/events/lists) get
    // `shaped` from the actual raw via the planner (never forced into numbers).
    const shape = classifyRaw(raw.raw);
    let shaped: Record<string, unknown> | undefined;
    if (shape !== 'metric-series' && shape !== 'scalar') {
      shaped = planWidget(raw.raw, req.widgetType).data;
    } else if (transformed.length && req.widgetType) {
      const window = req.window ? { from: new Date(req.window.fromMs).toISOString(), to: new Date(req.window.toMs).toISOString() } : undefined;
      shaped = shapeSeriesSet(req.widgetType, transformed, { window, groupBy: manifest.scope.query?.groupBy });
    }
    return { outcome: 'ok', data: { series: produced, shape, shaped, seriesSet: transformed }, provenance, resourceUsage: { wallMs } };
  }
}
