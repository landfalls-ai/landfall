// ports.ts — the injected boundaries the engine drives. (Feature 003, T007.)
//
// The engine is agent-agnostic and data-source-agnostic: it depends on these
// ports, not on the Diagnosis Agent (later feature) or on @landfall/signals directly.
// Tests inject a deterministic stub CodeGenerator + a fake DataProxy; production
// injects the real agent + the SignalsDataProxy (which wraps feature-002's
// read-only credential proxy).

/** The verified caller context. Tenant comes from the session, NEVER from module input. */
export interface CallerContext {
  tenantId: string;
  actorId: string;
  /** Feature 046 (FR-035/FR-042a): which of the organization's connections this
   * widget reads. Comes from the SIGNED, DURABLE descriptor — like `tenantId`,
   * never from module input, and never re-inferred at render time. */
  connectionId?: string;
  /** Feature 20260904-130050: the member account under a management connection,
   * from the SIGNED `scope.query.account` — never from module input. */
  accountId?: string;
  /** specs/20261003-030000-mysql-signals: the incident whose room the widget is rendered in,
   * set server-side from the route (never from module input). A source that is read only for
   * an incident it is involved in (a Kubernetes cluster, a MySQL agent's databases) needs it;
   * every other source ignores it. */
  incidentId?: string;
}

/**
 * A raw provider read result. Structurally compatible with feature-002's
 * `RawResult` (the SignalsDataProxy adapts it 1:1) — no cross-provider
 * normalization; `raw` is the provider's native payload.
 */
export interface RawData<T = unknown> {
  source: string;
  operation: string;
  params: Record<string, unknown>;
  fetchedAt: string;
  raw: T;
  partial?: boolean;
  error?: string;
}

/** A scoped plugin invocation the host derives from the module's descriptor. */
export interface Invocation {
  source: string;
  operation: string;
  params: Record<string, unknown>;
  /** Feature 20260904-130050: the bounded window the host resolved for this render;
   * the proxy writes it into the provider's own time params (`applyWindow`). */
  window?: { fromMs: number; toMs: number };
}

/**
 * The engine's ONLY data capability. Read-only. The concrete implementation
 * (SignalsDataProxy) holds no credentials of its own — it routes to feature-002's
 * credential proxy, which owns them.
 */
export interface DataProxy {
  fetch(ctx: CallerContext, invocation: Invocation): Promise<RawData>;
}

/** What the widget should show — supplied by the agent layer (out of scope here). */
export interface WidgetIntent {
  type: string;
  title?: string;
  question: string;
  /** Feature 20260904-130050: the module name the template compiles under. The
   * build pipeline derives `moduleId` from it, so it MUST be unique per widget
   * (the widget id) — two same-title widgets used to share one module. */
  name?: string;
}

/** Source the pipeline compiles+validates+signs. `wat` for now (research D10 open). */
export interface GeneratedCode {
  name: string;
  wat: string;
}

/**
 * The interface the engine calls to (re)generate a widget's code. Implemented by
 * the Diagnosis Agent later; stubbed with a deterministic fixture generator for
 * tests/evals. `priorError` drives the self-debug loop (US2).
 */
export interface CodeGenerator {
  generate(intent: WidgetIntent, priorError?: string): Promise<GeneratedCode>;
}

/**
 * Where per-execution RENDER audit records are emitted (feature-001 audit in
 * production). Pluggable-core R22 renamed this from `AuditSink`: the platform's
 * hash-chained audit port of that name now lives in `@landfall/observability`
 * (`AUDIT_SINK`); this one is the sandbox host's per-render provenance line.
 */
export interface RenderAuditSink {
  record(entry: ExecutionAudit): void;
}

/** The audited shape of one execution (actor/tenant/code-hash/plugins/outcome/usage). */
export interface ExecutionAudit {
  tenantId: string;
  actorId: string;
  incidentId?: string;
  widgetId?: string;
  moduleId: string;
  codeHash: string;
  outcome: 'ok' | 'error';
  errorKind?: string;
  pluginCalls: Array<{ source: string; operation: string; fetchedAt: string; partial?: boolean }>;
  resourceUsage: { wallMs: number };
}
