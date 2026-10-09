// agent.ts — contracts for the Diagnosis Agent (feature 004/013/014). Zod schemas
// for the agent's capability-scoped tool inputs, its widget request, and the
// `agent.*` timeline event payloads. These validate at the boundary: the model
// supplies only these fields (tenant/scope come from the trusted RunContext, never
// here). RAW telemetry the agent reads is NEVER normalized — these schemas cover
// the agent's own emitted structures, not the provider payloads.
import { z } from 'zod';
import { WIDGET_TYPES } from '@landfall/widget-catalog';
import { TimeWindowSchema } from './dashboards';
// Feature 20260904-130050: the widget type list comes from @landfall/widget-catalog,
// the one source every surface derives from (a drift test asserts it).

// ---- shared vocab ----
// Feature 20260818-202035 (US4, T023): 'codeFinding' added. NOTE (senior
// review finding 5): this schema is NOT what's enforced at runtime — the
// actual, hand-duplicated copy the diagnosis-agent engine validates its own
// tool calls against is libs/diagnosis-agent/src/tools.mjs's own z.enum
// (see T024, widened in lockstep). This file is kept in sync as the
// documented/typed contract, not the enforcement point.
export const WidgetTypeSchema = z.enum(WIDGET_TYPES);
export type WidgetTypeDto = z.infer<typeof WidgetTypeSchema>;

export const WidgetTransformSchema = z.enum(['passthrough', 'clamp-negative', 'last-value', 'rate']);
export type WidgetTransformDto = z.infer<typeof WidgetTransformSchema>;

// ---- tool inputs (the model supplies ONLY these; scope/tenant are injected) ----
export const QueryMetricInputSchema = z.object({
  source: z.string().min(1),
  operation: z.string().min(1),
  resource: z.string().min(1),
});
/** Discovery (feature 013): enumerate what exists; resource is discovered, not required.
 * 20260906-204144-data-source-sdk (T036): kind-based (the source's canonical `metrics.list` /
 * `logs.streams`), addressable to a connection / member account like `query_metric`. */
export const DiscoverMetricsInputSchema = z.object({
  source: z.string().min(1),
  namespace: z.string().optional(),
  connection: z.string().optional(),
  account: z.string().optional(),
});
export const DiscoverLogGroupsInputSchema = z.object({
  source: z.string().min(1),
  prefix: z.string().optional(),
  connection: z.string().optional(),
  account: z.string().optional(),
});

/**
 * Feature 20260818 (GitHub source-control integration): pins a finding to a
 * specific GitHub artifact (commit/PR/file/line). Optional and additive —
 * absent for infrastructure findings, present for source-control ones
 * (spec FR-008/FR-015). `permalink` is pinned to `ref` (a commit SHA), not a
 * branch, so it stays valid even if the branch moves on (spec SC-003); it can
 * still 404 if the commit itself is later force-pushed away, which is why a
 * finding's own `text`/`resource` remain authoritative regardless of whether
 * the link still resolves — this field is provenance, not the source of truth.
 */
export const CodeRefSchema = z.object({
  provider: z.literal('github'),
  owner: z.string().min(1),
  repo: z.string().min(1),
  ref: z.string().min(1), // commit SHA the finding is anchored to
  path: z.string().optional(),
  lineStart: z.number().int().positive().optional(),
  lineEnd: z.number().int().positive().optional(),
  pullRequestNumber: z.number().int().positive().optional(),
  permalink: z.string().url(),
});
export type CodeRefDto = z.infer<typeof CodeRefSchema>;

/**
 * Feature 20260818-202035 (US4, T023): a code snippet captured AT FINDING
 * TIME, never re-fetched on render (spec Clarification Q3). Factored out so
 * both `CodeFindingWidgetPayloadSchema` and `PostFindingInputSchema` share
 * one definition (feature 20260819 follow-up: closes research.md D4's
 * documented gap — until now this shape only ever arrived via the edge-
 * consolidation contribution path, never from the live diagnosis-agent's
 * own `post_finding` tool call).
 */
export const CodeSnippetSchema = z.object({
  lines: z.array(z.string()),
  startLine: z.number().int().positive(),
});
export type CodeSnippetDto = z.infer<typeof CodeSnippetSchema>;

/**
 * Feature 20260818-202035 (US4, T023): the `codeFinding` widget's payload —
 * the `agent.widget.executed` event's `data` field for this widget type.
 * Reuses `CodeRefSchema` verbatim (not duplicated). `snippet` is captured at
 * finding time, per the spec's Clarification session Q3 — never re-fetched
 * on render (contracts/codefinding-widget.md).
 */
export const CodeFindingWidgetPayloadSchema = z.object({
  codeRef: CodeRefSchema,
  snippet: CodeSnippetSchema,
  findingSeq: z.number().int(),
});
export type CodeFindingWidgetPayloadDto = z.infer<typeof CodeFindingWidgetPayloadSchema>;

export const PostFindingInputSchema = z.object({
  text: z.string().min(1),
  resource: z.string().min(1), // must cite a scoped resource (provenance, enforced by the guard)
  codeRef: CodeRefSchema.optional(),
  // Feature 20260819 follow-up: present alongside codeRef when the finding is
  // about specific code the agent itself read via a github tool call — lets
  // the SAME post_finding call the live agent already makes produce a
  // dedicated codeFinding canvas widget (permalink back to GitHub, exact
  // lines) instead of that content only ever appearing as chat prose.
  snippet: CodeSnippetSchema.optional(),
});

/** Feature 20260904-130050: a widget carries the SAME read as query_metric (source,
 * operation, resource, params, connection, account) plus a window and a grouping
 * hint. `source`/`operation` stay optional for the legacy resource-only call. */
export const AddWidgetInputSchema = z.object({
  widgetType: WidgetTypeSchema,
  title: z.string().min(1),
  resource: z.string().min(1),
  source: z.string().min(1).optional(),
  operation: z.string().min(1).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  connection: z.string().optional(),
  account: z.string().optional(),
  window: TimeWindowSchema.optional(),
  groupBy: z.string().optional(),
  transform: WidgetTransformSchema.default('passthrough'),
  rationale: z.string().min(1),
});

export const RaiseHypothesisInputSchema = z.object({
  statement: z.string().min(1),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.string()).min(1), // at least one evidence resource
});

export const ProposeRemediationInputSchema = z.object({
  description: z.string().min(1),
  dryRunPreview: z.string().min(1),
});

// ---- agent timeline event payloads (actorType 'system'/'agent', actorId 'diagnosis-agent') ----
export const AGENT_EVENT_TYPES = [
  'agent.run.started', 'agent.run.concluded', 'agent.run.gaveup',
  'agent.query', 'agent.finding', 'agent.hypothesis.raised', 'agent.remediation.proposed',
  'agent.widget.requested', 'agent.widget.codegen', 'agent.widget.validated',
  'agent.widget.signed', 'agent.widget.executed', 'agent.widget.rendered', 'agent.widget.refreshed', 'agent.widget.failed',
] as const;
export const AgentEventTypeSchema = z.enum(AGENT_EVENT_TYPES);
export type AgentEventType = z.infer<typeof AgentEventTypeSchema>;

export const AgentQueryPayloadSchema = z.object({
  source: z.string().optional(), operation: z.string().optional(), resource: z.string().optional(), denied: z.boolean().optional(),
});
export const AgentFindingPayloadSchema = z.object({
  text: z.string(),
  resource: z.string(),
  codeRef: CodeRefSchema.optional(), // feature 20260818 — see PostFindingInputSchema's own comment
  snippet: CodeSnippetSchema.optional(), // feature 20260819 follow-up — see PostFindingInputSchema's own comment
});
export const AgentHypothesisPayloadSchema = z.object({
  statement: z.string(), confidence: z.number().min(0).max(1), evidence: z.array(z.string()).default([]),
});
export const AgentRemediationProposedPayloadSchema = z.object({
  description: z.string(), dryRunPreview: z.string(), status: z.literal('proposed').default('proposed'),
});

/** The structured widget request the agent emits (feature 005). */
export const WidgetRequestSchema = z.object({
  widgetId: z.string(),
  type: WidgetTypeSchema,
  title: z.string(),
  request: z.object({
    query: z.object({ source: z.string(), operation: z.string(), resource: z.string() }),
    transform: WidgetTransformSchema,
  }),
  rationale: z.string().optional(),
  provenance: z.object({ resource: z.string() }).optional(),
});
export type WidgetRequestDto = z.infer<typeof WidgetRequestSchema>;

/** Lookup a tool-input schema by tool name (undefined for unknown tools). */
export const AGENT_TOOL_INPUT_SCHEMAS = {
  query_metric: QueryMetricInputSchema,
  discover_metrics: DiscoverMetricsInputSchema,
  discover_log_groups: DiscoverLogGroupsInputSchema,
  post_finding: PostFindingInputSchema,
  add_widget: AddWidgetInputSchema,
  raise_hypothesis: RaiseHypothesisInputSchema,
  propose_remediation: ProposeRemediationInputSchema,
} as const;
