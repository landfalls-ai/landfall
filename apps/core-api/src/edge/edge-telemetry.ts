// edge-telemetry.ts — one place that decides what an Edge span is allowed to
// carry (Landfall Edge T218).
//
// The constitution's Definition of Done requires *"observability
// (health/metrics/traces) present"*, and this feature adds ~8 core-api routes, a
// new per-participant realtime channel and a long-lived desktop daemon. Nothing
// else in `tasks.md` covered it.
//
// ── WHY A HELPER AND NOT `withSpan` AT EACH CALL SITE ───────────────────────
//
// `withSpan` is exactly the right primitive and this wraps it rather than
// replacing it — `@landfall/observability` stays the only tracing dependency and
// no parallel abstraction is introduced. What the helper adds is ONE enforcement
// of the rule below, instead of a rule restated in a comment at fifteen call
// sites, where the sixteenth is the one that leaks.
//
// ── THE RULE: IDENTIFIERS AND CLASSIFICATIONS, NEVER CONTENT ────────────────
//
// A span is exported to a system with a different retention policy, a different
// access model and a different audience from the incident timeline. T164 already
// settled the equivalent question for the guardrail journal — a decision records
// a CLASSIFICATION and a RULE ID, never the command — and telemetry is the same
// question with a wider blast radius, because a trace backend is typically
// readable by anyone with platform access rather than by the room.
//
// So: incident ids, actor ids, rule ids, tiers, outcomes and counts. NEVER a
// command, a captured summary, a proposal body, a chat message, a lineKey
// LABEL, a display name or anything a redactor was ever asked to look at.
// `EdgeSpanAttributes` is deliberately narrow so adding one of those is a type
// error rather than a judgment call at 3am.
import { withSpan, setActiveSpanAttribute } from '@landfall/observability';

/**
 * What an Edge span may carry.
 *
 * ⚠️ `lineKey` IS ADMITTED AND `label` IS NOT, and that distinction is the
 * whole shape of this type. A `lineKey` is a normalized bare identifier
 * (`lineKeyPattern`, lowercase, no whitespace) chosen from a bounded vocabulary
 * — `cdn`, `origin-rollback`. A `label` is free text a person typed, and free
 * text a person typed during an incident is exactly what `libs/edge-redaction`
 * exists for.
 */
export interface EdgeSpanAttributes {
  incidentId?: string;
  /** The verified session subject. An id, never a display name. */
  humanActorId?: string;
  /** Server-issued, from `edge/join`. */
  agentInstanceId?: string;
  /** Normalized identifier only — see this interface's note. */
  lineKey?: string;
  /** A named rule, e.g. `route.own-line-ruled-out.v1`. */
  ruleId?: string;
  /** Delivery tier (`interrupt` | `next-turn` | `available-on-read` | …). */
  tier?: string;
  /** Attach tier (`full` | `default` | `minimum` | `detached`) — FR-032. */
  attachTier?: string;
  /** `blocking` | `advisory` — T174 (4). */
  enforcement?: string;
  /** A bounded classification, never a command. */
  classification?: string;
}

/** OpenTelemetry attribute keys, namespaced so an Edge span is greppable. */
const KEYS: Record<keyof EdgeSpanAttributes, string> = {
  incidentId: 'incident.id',
  humanActorId: 'edge.human_actor_id',
  agentInstanceId: 'edge.agent_instance_id',
  lineKey: 'edge.line_key',
  ruleId: 'edge.rule_id',
  tier: 'edge.tier',
  attachTier: 'edge.attach_tier',
  enforcement: 'edge.enforcement',
  classification: 'edge.classification',
};

function toAttributes(input: EdgeSpanAttributes): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'string' && value) out[KEYS[key as keyof EdgeSpanAttributes]] = value;
  }
  return out;
}

/**
 * Run one Edge operation inside a span.
 *
 * When the operation returns something carrying an `outcome` string — which
 * every arbitrated Edge write does (`claimed`/`already-held`, `ruled-out`,
 * `recorded`/`refused`) — it is stamped as `edge.outcome` automatically. That
 * is the attribute the counters T218 asks for are derived from: "how many
 * claims lost a race", "how many guardrail decisions denied", "delivered vs
 * demoted" are all `count by edge.outcome` over these spans.
 *
 * ⚠️ COUNTS COME FROM SPANS RATHER THAN FROM AN OTEL METRICS PIPELINE, AND THAT
 * IS A DECISION RATHER THAN AN OMISSION. This repo registers a `NodeSDK` with a
 * TRACE exporter only — there is no `MeterProvider` anywhere, so a
 * `metrics.getMeter()` counter added here would be a permanent no-op: a write
 * path with no reader, and a metric nobody would notice missing, which is worse
 * than an honest span. Standing up a metrics pipeline is a platform change
 * affecting every service (a new exporter, a new collector signal, new config
 * keys), not a polish task inside one feature. Recorded here so the next person
 * finds a decision instead of an oversight — if a `MeterProvider` is ever added,
 * this is the one file that needs a second look.
 */
export async function edgeSpan<T>(
  name: string,
  attributes: EdgeSpanAttributes,
  fn: () => Promise<T>,
): Promise<T> {
  return withSpan(
    name,
    async () => {
      const result = await fn();
      const outcome = (result as { outcome?: unknown } | undefined)?.outcome;
      if (typeof outcome === 'string') setActiveSpanAttribute('edge.outcome', outcome);
      return result;
    },
    toAttributes(attributes),
  );
}
