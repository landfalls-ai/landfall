// ports.d.mts — pluggable-core (T062, research.md R14). The ONE declaration of
// the capability wall between the ESM diagnosis engine and whoever hosts it:
// `AgentPorts` is exactly what `tools.mjs`'s `buildTools(ctx, ports)` consumes
// and `AgentContext` is exactly what `runner.mjs`/`answer.mjs`/`codegen.mjs`/
// `guards.mjs` read off `ctx`. Every shape below is derived from those call
// sites and from what the four constructions pass (`diagnosis.service.ts`,
// `chat-reaction.service.ts`, `live-data.ts`'s `buildLiveDataPorts`, and the
// fixture in `scenario.mjs`) — nothing here is a wish list.
//
// core-api compiles under `moduleResolution: node`, which cannot resolve a
// `.d.mts` from a CommonJS file, so `apps/core-api/src/diagnosis/agent-ports.ts`
// re-declares these shapes in TypeScript and `agent-ports.spec.ts` reads this
// file as text to keep the two in step (the same arrangement as
// `model-provider.d.mts` / `model-provider.token.ts`).
//
// Payload shapes are `type` aliases rather than `interface`s on purpose: an
// object-literal type gets TypeScript's implicit index signature, so a host
// port typed over `Record<string, unknown>` (the timeline append shape) is
// still assignable here; an interface would not be.

// ---------------------------------------------------------------------------
// AgentContext — the trusted RunContext. Scope and tenant come from here, never
// from model input (guards.mjs); the model cannot widen any of it.
// ---------------------------------------------------------------------------

/** One operation a scope source advertises, descriptor docs verbatim (`OperationDescriptor` in @landfall/signals). */
export type ScopeOperation = {
  operation: string;
  description: string;
  /** Per-param hints (`paramName` → hint), advisory only; rendered into the opening prompt. */
  params: Record<string, string>;
  /** 20260906-204144-data-source-sdk: what this operation reads (`metrics` | `logs` |
   * `changes` | `chat`) — `renderScope` and `defaultOperationFor` route by it. */
  kind?: 'metrics' | 'logs' | 'changes' | 'chat';
  /** Which canonical call this operation backs, when it does (`metrics.list` /
   * `metrics.range` / `logs.streams` / `logs.range`), rendered by `renderScope`. */
  canonical?: 'list' | 'range' | 'streams';
};

/**
 * One entry of the run's capability catalog (feature 079): a queryable
 * (source, connection [, member account]) carrying THAT source's own operations.
 * `guards.mjs` enforces the source↔operation pairing against this list.
 */
export type ScopeCapability = {
  source: string;
  connectionId?: string;
  label?: string;
  accountId?: string;
  /** Trusted, server-computed hint (e.g. GitHub's service→repo mappings), rendered by `renderScope`. */
  contextHint?: string;
  operations: ScopeOperation[];
};

/**
 * `ctx.scope`. `capabilities` is optional only because `guards.mjs` treats an
 * absent list as "refuse everything" (fail-closed); every real construction sets it.
 */
export type AgentScope = {
  capabilities?: ScopeCapability[];
  /** The resources a finding/widget may cite (provenance) and a read may target. */
  resources: string[];
};

/** One widget-catalog entry as `catalogForAgents()` injects it (`ctx.widgetCatalog`). */
export type AgentWidgetCatalogEntry = {
  type: string;
  label?: string;
  purpose: string;
  bestFor?: string[];
  dataShape?: string;
  options?: {
    queryBacked?: boolean;
    /** 20260921-140000: Landfall builds this type from its own records. */
    built?: 'platform';
    window?: boolean;
    groupBy?: boolean;
    maxSeries?: number;
    dataOnly?: boolean;
  };
};

export type AgentContext = {
  tenantId: string;
  incidentId: string;
  /** What the incident is about, in the opening prompt ("Incident X was opened for <entityHint>"). */
  entityHint: string;
  /**
   * The UNTRUSTED alert/chat text the incident was opened with. Set only on the
   * live path; absent, `buildOpeningPrompt` uses the fixture's hardcoded sentence.
   */
  narrative?: string;
  scope: AgentScope;
  /** The widget types the model may build (add_widget's enum, describe_widget_types). Absent on the fixture path. */
  widgetCatalog?: AgentWidgetCatalogEntry[];
  /**
   * The server's clock when the run starts (ISO, UTC), and when the incident opened. TRUSTED.
   * Live path only: without them the model knows times of day from the findings but not the
   * date, and wrote widget windows in 2024. Absent, the prompt is the fixture's, unchanged.
   */
  now?: string;
  openedAt?: string;
};

// ---------------------------------------------------------------------------
// AgentPorts — what the tools call OUT to. Read/narrate/propose only: there is
// no write or execute port (Constitution V; suggest-only, v2.0.0).
// ---------------------------------------------------------------------------

/** The read `query_metric` issues (its zod input, verbatim). `resource: '*'` is the discovery fallback. */
export type DataQueryInput = {
  source: string;
  operation: string;
  resource: string;
  /** Which of the source's connections to read, when it has more than one. */
  connection?: string;
  /** Member account id, only under a management connection that declares it. */
  account?: string;
  /** Free-form provider params, passed verbatim to the provider SDK. */
  params?: Record<string, unknown>;
};

/** A discovery read (`discover_metrics` / `discover_log_groups`): enumerates, so no pre-listed resource. */
export type DiscoveryInput = {
  source: string;
  operation: string;
  params?: Record<string, unknown>;
};

/**
 * A raw provider response. It is JSON-stringified back to the model untouched
 * (never normalized, owner directive); the only thing `tools.mjs` inspects is a
 * truthy `error` property, which marks the read failed (`kind: 'query-failed'`).
 */
export type DataQueryResult = unknown;

/**
 * What the tools narrate to the host, one event per read attempt. Every site in
 * `tools.mjs` carries the full triple (discovery narrates `resource: '(discovery)'`,
 * the org-memory consultation narrates the topic as its resource).
 *
 * specs/20260921-101054-war-room-chat-context (research.md R5): a `step` is the
 * one non-read narration — a short line of what the agent is about to do
 * ("Querying core-api error rate"), emitted before a tool call. The host lands
 * it as an `agent.step` timeline event `{ text, runSeq }`; the war room folds
 * those into the run's live progress row.
 */
export type NarrationEvent =
  | {
      kind: 'query' | 'query-failed' | 'denied';
      source: string;
      operation: string;
      resource: string;
      connection?: string;
      account?: string;
      params?: Record<string, unknown>;
      /** `query-failed` only: `String(raw.error)`. */
      error?: string;
    }
  | {
      kind: 'step';
      /** <= 200 chars; the host truncates anything longer. */
      text: string;
    };

/** `post_finding`'s payload. `codeRef` and `snippet` travel together or not at all. */
export type AgentFinding = {
  text: string;
  /** The scope resource this finding is based on (provenance, required). */
  resource: string;
  codeRef?: {
    provider: 'github';
    owner: string;
    repo: string;
    ref: string;
    path?: string;
    lineStart?: number;
    lineEnd?: number;
    pullRequestNumber?: number;
    permalink: string;
  };
  snippet?: {
    lines: string[];
    startLine: number;
  };
};

/** `raise_hypothesis`'s payload (its zod input, verbatim). */
export type AgentHypothesis = {
  statement: string;
  /** 0..1 */
  confidence: number;
  /** Scope resources cited as evidence. */
  evidence: string[];
};

/**
 * `propose_remediation`'s payload. SUGGESTION ONLY: a human applies it outside
 * Landfall. The host shows it as a fix only when it rests on an evidence-backed
 * hypothesis; `temporary` puts it in the fast-fix lane instead of the durable one.
 */
export type AgentProposal = {
  description: string;
  dryRunPreview: string;
  status: 'proposed';
  /** A quick, temporary action that stops the impact while the durable fix is made. Absent for the durable fix. */
  temporary?: boolean;
  /** Present with `temporary`: what the action affects while it is in place. */
  blastRadius?: string;
  /** Present with `temporary`: how to reverse it. */
  undo?: string;
};

/** A widget's own default window (`@landfall/widget-catalog`'s `TimeWindow`). */
export type AgentTimeWindow = { lookback: string } | { from: string; to: string };

/** What `codegen.mjs`'s `buildWidgetSpec` emits and `add_widget` hands to `ports.widget`. */
export type AgentWidgetSpec = {
  widgetId: string;
  type: string;
  title: string;
  dataContractRef: string;
  /** What the dashboard engine's CodeGenerator template compiles to a signed module. */
  request: {
    /**
     * 20260921-140000: a PLATFORM-BUILT widget names the entity it is about instead of
     * a query, because Landfall assembles it from its own records. Present exactly when
     * `query` is absent.
     */
    subject?: { entityKey: string };
    query?: {
      source: string;
      operation: string;
      resource: string;
      params?: Record<string, unknown>;
      connection?: string;
      account?: string;
    };
    transform: string;
    window?: AgentTimeWindow;
    groupBy?: string;
  };
  rationale: string;
  provenance: { resource: string };
};

/**
 * The REAL outcome of a widget build, once it lands. `check_widget_status`
 * reports it; `stage: 'scope'` is never retried. A host that builds nothing
 * (the fixture) returns nothing.
 */
export type AgentWidgetOutcome = {
  ok: boolean;
  stage?: 'scope' | 'build' | 'execute';
  error?: string;
};

/** One row of `read_room_activity`: another investigator's published claim, compact and attributed. UNTRUSTED DATA. */
export type RoomActivityRow = {
  seq?: number;
  type?: string;
  who?: string;
  text: string;
  /** Present (and true) only for a row NOT yet admitted to the shared context. */
  staged?: boolean;
};

/** What `query_org_memory` returns; `{ entries: [] }` is also what an absent/failed lookup looks like. */
export type OrgMemoryLookup = {
  entries: Array<{
    subjectKey: string;
    title: string;
    summary: string;
    confidence: string;
    sourceIncidentIds: string[];
    /** specs/20261002-second-brain-learning-cycle (FR-026): how far a belief
     * can be leaned on. `maturity` is seedling, growing, established or
     * retired; `corroborations` is how many distinct incidents it rests on;
     * `contested` is true when an active belief disputes it. Absent on an
     * architecture-derived entry, which is not a belief. */
    maturity?: string;
    corroborations?: number;
    contested?: boolean;
  }>;
};

export type AgentPorts = {
  data: {
    /** The one read port. Out-of-scope triples are denied by `guards.mjs` BEFORE this is called. */
    query: (ctx: AgentContext, input: DataQueryInput) => Promise<DataQueryResult>;
  };
  /**
   * Discovery reads. When absent, `tools.mjs` routes discovery through
   * `data.query` with `resource: '*'`.
   */
  discover?: (ctx: AgentContext, input: DiscoveryInput) => Promise<DataQueryResult>;
  /** Timeline narration of every read attempt. Optional: the tools call it with `?.`. */
  narrate?: (event: NarrationEvent) => void;
  finding: (finding: AgentFinding) => void;
  hypothesis: (hypothesis: AgentHypothesis) => void;
  /**
   * Requests a widget build. Fire-and-forget from the model's turn: the tools
   * `Promise.resolve()` whatever this returns, so a synchronous host (the
   * fixture) and an async one (core-api's build pipeline) both work.
   */
  widget: (spec: AgentWidgetSpec) => AgentWidgetOutcome | void | Promise<AgentWidgetOutcome | void>;
  proposal: (proposal: AgentProposal) => void;
  /** The shared room as a data source (`read_room_activity`). Absent → "room connection not available". */
  room?: {
    updates: (ctx: AgentContext, sinceSeq: number) => Promise<RoomActivityRow[]>;
  };
  /** The organization's own institutional memory (`query_org_memory`). Absent → `{ entries: [] }`. */
  orgMemory?: {
    query: (ctx: AgentContext, topic: string) => Promise<OrgMemoryLookup>;
  };
  /**
   * 20260906-204144-data-source-sdk (T034, T036): the KIND-based discovery ports.
   * `discover_metrics` / `discover_log_groups` call these instead of naming a
   * provider operation; absent means "this run has no kind ports" (the
   * fixture/eval scope), and the tools answer `discovery-unavailable` honestly
   * rather than inventing data.
   */
  metrics?: {
    list: (ctx: AgentContext, i: { source: string; connection?: string; account?: string; namespace?: string; match?: string }) => Promise<unknown>;
  };
  logs?: {
    streams: (ctx: AgentContext, i: { source: string; connection?: string; account?: string; prefix?: string; label?: string }) => Promise<unknown>;
  };
};
