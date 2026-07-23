// agent.ts — contracts for the Diagnosis Agent (feature 004/013/014). Zod schemas
// for the agent's capability-scoped tool inputs, its widget request, and the
// `agent.*` timeline event payloads. These validate at the boundary: the model
// supplies only these fields (tenant/scope come from the trusted RunContext, never
// here). RAW telemetry the agent reads is NEVER normalized — these schemas cover
// the agent's own emitted structures, not the provider payloads.
import { z } from 'zod';

// ---- shared vocab ----
export const WidgetTypeSchema = z.enum(['chart', 'stat', 'table', 'logView', 'timeline']);
export type WidgetTypeDto = z.infer<typeof WidgetTypeSchema>;

export const WidgetTransformSchema = z.enum(['passthrough', 'clamp-negative', 'last-value', 'rate']);
export type WidgetTransformDto = z.infer<typeof WidgetTransformSchema>;

// ---- tool inputs (the model supplies ONLY these; scope/tenant are injected) ----
export const QueryMetricInputSchema = z.object({
  source: z.string().min(1),
  operation: z.string().min(1),
  resource: z.string().min(1),
});
/** Discovery (feature 013): enumerate what exists; resource is discovered, not required. */
export const DiscoverMetricsInputSchema = z.object({ source: z.string().min(1), namespace: z.string().optional() });
export const DiscoverLogGroupsInputSchema = z.object({ source: z.string().min(1), prefix: z.string().optional() });

export const PostFindingInputSchema = z.object({
  text: z.string().min(1),
  resource: z.string().min(1), // must cite a scoped resource (provenance, enforced by the guard)
});

export const AddWidgetInputSchema = z.object({
  widgetType: WidgetTypeSchema,
  title: z.string().min(1),
  resource: z.string().min(1),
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
export const AgentFindingPayloadSchema = z.object({ text: z.string(), resource: z.string() });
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
