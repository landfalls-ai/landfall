// opening-context.ts — #1102: derive the diagnosis agent's opening framing from
// the incident's own real data, instead of a hardcoded CloudFront-5xx sentence,
// and derive the server-computed resource slots that make a configured
// non-canonical source (Coralogix, Datadog, whatever ships next) actually
// queryable.
//
// PURE: no Prisma, no HTTP, no model — mirrors hypothesis-evidence.ts's shape.
// The caller (diagnosis.service.ts) does the I/O (an already vetted/
// quarantine-filtered timeline read) and the live-source discovery (already
// derived from SignalsService.listPlugins via buildLiveScope), and passes the
// results in here. Nothing in this file reads a database, a config, or a
// per-provider list — which is what keeps it dynamic across every integration
// an organization might connect, present or future, with zero code change.
//
// Security invariant (unchanged by this file, and provably so): `ctx.scope` is
// built ONLY from `sources` (already 100% server-computed) by
// widenResourcesForConfiguredSources — that function's signature takes no text
// input at all, so no alert body or chat message can ever influence what ends
// up in scope. The narrative text derived here only ever shapes the PROMPT'S
// FRAMING SENTENCE (consumed by runner.mjs, which frames it explicitly as
// untrusted DATA) — never the scope guards.mjs enforces.

/** The minimal shape this file needs from a timeline row — a structural subset
 * of `TimelineEventDto`, so this file has no dependency on core-api's Prisma
 * types. */
export interface NarrativeRow {
  type?: string;
  actorType?: string;
  payload?: Record<string, unknown> | null;
}

export interface OpeningNarrative {
  /** Always present — a neutral sentence when nothing real exists. Length-capped. */
  narrative: string;
  entityHint: string;
  origin: 'trigger' | 'chat' | 'fallback';
}

const MAX_LEN = 500;
const FALLBACK_NARRATIVE = 'No description was provided yet for this incident.';
const FALLBACK_ENTITY_HINT = 'an unspecified entity';

function truncate(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_LEN ? `${trimmed.slice(0, MAX_LEN)}…` : trimmed;
}

function entityHintFrom(entity: unknown, title: string): string {
  if (entity && typeof entity === 'object') {
    const e = entity as Record<string, unknown>;
    const kind = typeof e.kind === 'string' ? e.kind : undefined;
    const id = typeof e.id === 'string' ? e.id : undefined;
    if (id) return kind ? `${kind} ${id}` : id;
  }
  return title || FALLBACK_ENTITY_HINT;
}

/**
 * `incident.triggered` (the platform's own record of the alert — already
 * normalized to a common `{source,title,rawSummary,entity}` shape by the
 * trigger-ingest pipeline for EVERY provider, so this function needs no
 * per-integration knowledge at all) wins if present. Else the first HUMAN
 * `chat.message` (`actorType === 'human'` — never an agent's own narration,
 * which would let an agent's own prior turn seed the next). Else a neutral
 * fallback — never the hardcoded CloudFront/CloudWatch sentence, which is the
 * caller's job to substitute only for the true non-live/fixture path.
 *
 * `rows` MUST already be quarantine/admission-filtered by the caller — this
 * function does not re-derive trust, only picks the first matching row.
 */
export function deriveOpeningNarrative(rows: readonly NarrativeRow[]): OpeningNarrative {
  const triggered = rows.find((r) => r.type === 'incident.triggered');
  if (triggered) {
    const p = triggered.payload ?? {};
    const source = typeof p.source === 'string' && p.source ? p.source : 'a monitoring system';
    const title = typeof p.title === 'string' ? p.title : '';
    const rawSummary = typeof p.rawSummary === 'string' ? p.rawSummary : '';
    const entityHint = entityHintFrom(p.entity, title);
    const narrative = truncate(
      [`A ${source} alert opened this incident${title ? `: "${title}"` : '.'}`, rawSummary && rawSummary !== title ? rawSummary : '']
        .filter(Boolean)
        .join(' '),
    );
    return { narrative, entityHint, origin: 'trigger' };
  }

  const humanChat = rows.find((r) => r.type === 'chat.message' && r.actorType === 'human');
  if (humanChat) {
    const text = typeof humanChat.payload?.text === 'string' ? humanChat.payload.text.trim() : '';
    if (text) {
      return {
        narrative: truncate(`A team member declared this incident and described it: "${text}"`),
        entityHint: FALLBACK_ENTITY_HINT,
        origin: 'chat',
      };
    }
  }

  return { narrative: FALLBACK_NARRATIVE, entityHint: FALLBACK_ENTITY_HINT, origin: 'fallback' };
}

/**
 * One generic `${source}/query` resource slot per organization-configured
 * source OTHER than the canonical CloudWatch bootstrap — so a connected
 * Coralogix/Datadog/etc. is actually queryable via query_metric's generic
 * `params` field and live-data.ts's existing generic routing branch, not just
 * named in `ctx.scope.sources`.
 *
 * DYNAMIC BY CONSTRUCTION: `sources` is whatever `SignalsService.listPlugins`
 * reports THIS organization has connected right now — this function never
 * enumerates providers by name and never reads alert/chat text, so it cannot
 * be steered by prompt injection, and a newly added `SourcePlugin` becomes
 * reachable with zero changes here (mirrors feature 046 SC-010's "no bespoke
 * wiring, no second detector" precedent).
 */
export function widenResourcesForConfiguredSources(sources: readonly string[], canonicalSource = 'cloudwatch'): string[] {
  return sources.filter((s) => s !== canonicalSource).map((s) => `${s}/query`);
}

/**
 * The full dynamic `ctx.scope.resources` for a live run: the canonical
 * bootstrap resource keys ONLY when the canonical source is actually among
 * this organization's connected sources (previously spliced in
 * unconditionally, regardless of whether the org had it — a pre-existing
 * spec-053 quirk, fixed here), plus a generic query slot for every other
 * connected source. Extracted as its own pure function so this — the actual
 * per-organization dynamism — is unit-testable without standing up
 * diagnosis.service.ts's Nest DI graph.
 *
 * 112-diagnosis-run-scope-fix (R3): the canonical keys ALONE used to be the
 * only thing CloudWatch ever offered — every other configured source already
 * got a generic `${source}/query` catch-all via `widenResourcesForConfiguredSources`
 * above, which explicitly excludes `canonicalSource` from its own output.
 * CloudWatch was the sole exception with no such catch-all, which meant a
 * real organization's real CloudWatch resource (e.g. an actual log group
 * named in a real alert) could never be reached — only the six literal demo
 * keys were ever in scope, no matter what the connected account actually
 * contained (observed live on incident 019fffb7-4c34-…: a correct
 * `filterLogEvents` guess against the real log group named in the triggering
 * alert was denied purely for not being one of those six). Adding
 * `${canonicalSource}/query` here — ADDITIVELY, alongside the untouched
 * `canonicalResources` — closes that gap the same principled way every other
 * source already works, without touching the demo/eval scenario at all: the
 * six canonical keys remain unconditionally present whenever the canonical
 * source is connected, so `dashboard-live-demo.integration-spec.ts` and
 * `eval.mjs`'s recorded CloudFront-5xx scenario see exactly the same
 * resources as before this change.
 */
export function deriveLiveResources(
  sources: readonly string[],
  canonicalResources: readonly string[],
  canonicalSource = 'cloudwatch',
): string[] {
  return [
    ...(sources.includes(canonicalSource) ? [...canonicalResources, `${canonicalSource}/query`] : []),
    ...widenResourcesForConfiguredSources(sources, canonicalSource),
  ];
}
