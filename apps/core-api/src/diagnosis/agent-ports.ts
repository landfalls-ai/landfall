// agent-ports.ts — pluggable-core T063 (research.md R14, contracts/phase-1-ports.md
// AgentPorts). The CommonJS half of the capability wall between core-api and
// the ESM diagnosis engine.
//
// Re-declared from `libs/diagnosis-agent/src/ports.d.mts` rather than imported:
// core-api compiles under `moduleResolution: node`, which cannot resolve a
// `.d.mts` (or the ESM package entry) from a CommonJS file — the same reason
// `model-provider.token.ts` re-declares `ModelProviderConfig`. The `.d.mts` is
// the ONE authoritative declaration (it is what `tools.mjs` is checked
// against); this file must stay identical to it, and `agent-ports.spec.ts`
// reads the `.d.mts` as text and asserts every exported type and every
// top-level member of `AgentPorts`/`AgentContext` named there is named here,
// and nothing here is not named there.
//
// `DiagnosisEngine.runInvestigation`/`answerDirectedMessage` (esm-loader.ts)
// take these, and every construction of the ports object — the full run in
// `diagnosis.service.ts`, the directed chat turn in `chat-reaction.service.ts`,
// and `live-data.ts`'s `buildLiveDataPorts` (which `verification.service.ts`
// also calls) — is typed against them.

/** One operation a scope source advertises (`OperationDescriptor` in @landfall/signals, docs verbatim). */
export type ScopeOperation = {
  operation: string;
  description: string;
  params: Record<string, string>;
};

/** One entry of the run's capability catalog (feature 079). */
export type ScopeCapability = {
  source: string;
  connectionId?: string;
  label?: string;
  accountId?: string;
  /** Trusted, server-computed hint (e.g. GitHub's service→repo mappings), rendered by the engine's `renderScope`. */
  contextHint?: string;
  operations: ScopeOperation[];
};

/** `ctx.scope`. An absent `capabilities` list is fail-closed in the engine's guards. */
export type AgentScope = {
  capabilities?: ScopeCapability[];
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
    window?: boolean;
    groupBy?: boolean;
    maxSeries?: number;
    dataOnly?: boolean;
  };
};

/** The trusted RunContext: scope and tenant come from here, never from model input. */
export type AgentContext = {
  tenantId: string;
  incidentId: string;
  entityHint: string;
  /** The UNTRUSTED alert/chat text; live path only. */
  narrative?: string;
  scope: AgentScope;
  widgetCatalog?: AgentWidgetCatalogEntry[];
  /** The server's clock and the incident's opening time (ISO, UTC); live path only. */
  now?: string;
  openedAt?: string;
};

/** The read `query_metric` issues; `resource: '*'` is the discovery fallback. */
export type DataQueryInput = {
  source: string;
  operation: string;
  resource: string;
  connection?: string;
  account?: string;
  params?: Record<string, unknown>;
};

/** A discovery read — enumerates, so no pre-listed resource. */
export type DiscoveryInput = {
  source: string;
  operation: string;
  params?: Record<string, unknown>;
};

/** A raw provider response, returned to the model untouched; only a truthy `error` is inspected. */
export type DataQueryResult = unknown;

/**
 * One narrated read attempt (the engine always carries the full triple), or —
 * specs/20260921-101054-war-room-chat-context (research.md R5) — one `step`:
 * a short line of what the agent is about to do ("Querying core-api error
 * rate"), which the host lands as an `agent.step` timeline event.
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
      error?: string;
    }
  | {
      kind: 'step';
      /** <= 200 chars; the host truncates anything longer. */
      text: string;
    };

export type AgentFinding = {
  text: string;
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

export type AgentHypothesis = {
  statement: string;
  confidence: number;
  evidence: string[];
};

/** SUGGESTION ONLY — a human applies it outside Landfall. */
export type AgentProposal = {
  description: string;
  dryRunPreview: string;
  status: 'proposed';
  /** A quick, temporary action (the fast-fix lane); absent for the durable fix. */
  temporary?: boolean;
  /** Present with `temporary`: what the action affects while it is in place. */
  blastRadius?: string;
  /** Present with `temporary`: how to reverse it. */
  undo?: string;
};

export type AgentTimeWindow = { lookback: string } | { from: string; to: string };

/** What the engine's `buildWidgetSpec` emits and `add_widget` hands to `ports.widget`. */
export type AgentWidgetSpec = {
  widgetId: string;
  type: string;
  title: string;
  dataContractRef: string;
  request: {
    query: {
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

/** The REAL outcome of a widget build, once it lands (`check_widget_status`). */
export type AgentWidgetOutcome = {
  ok: boolean;
  stage?: 'scope' | 'build' | 'execute';
  error?: string;
};

/** One row of `read_room_activity`. UNTRUSTED DATA. */
export type RoomActivityRow = {
  seq?: number;
  type?: string;
  who?: string;
  text: string;
  staged?: boolean;
};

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

/** What the engine's tools call OUT to. Read/narrate/propose only — there is no write or execute port. */
export type AgentPorts = {
  data: {
    query: (ctx: AgentContext, input: DataQueryInput) => Promise<DataQueryResult>;
  };
  discover?: (ctx: AgentContext, input: DiscoveryInput) => Promise<DataQueryResult>;
  narrate?: (event: NarrationEvent) => void;
  finding: (finding: AgentFinding) => void;
  hypothesis: (hypothesis: AgentHypothesis) => void;
  widget: (spec: AgentWidgetSpec) => AgentWidgetOutcome | void | Promise<AgentWidgetOutcome | void>;
  proposal: (proposal: AgentProposal) => void;
  room?: {
    updates: (ctx: AgentContext, sinceSeq: number) => Promise<RoomActivityRow[]>;
  };
  orgMemory?: {
    query: (ctx: AgentContext, topic: string) => Promise<OrgMemoryLookup>;
  };
  /** 20260906-204144-data-source-sdk (T034, T036): the KIND-based discovery ports;
   * mirrors `libs/diagnosis-agent/src/ports.d.mts`'s `AgentPorts`. */
  metrics?: {
    list: (ctx: AgentContext, i: { source: string; connection?: string; account?: string; namespace?: string; match?: string }) => Promise<unknown>;
  };
  logs?: {
    streams: (ctx: AgentContext, i: { source: string; connection?: string; account?: string; prefix?: string; label?: string }) => Promise<unknown>;
  };
};
