// attribution.ts — feature 20260817-095429 (war-room review fixes, FR-001).
//
// ONE way to name a participant, used by every surface (chat bubbles, Status
// page rows, widget provenance, artifact footers, trail lines). The Landfall
// 51 review found four renderers printing four formats, one of them the raw
// humanActorId UUID. This helper wraps `participantName()` (feature 024's
// fallback chain: display name → agent label → neutral role word) and adds
// the agent label suffix and guest tag in one place. It never reads an id.
import { participantName } from './format';

export interface AttributionInput {
  displayName?: string | null;
  edgeAgentLabel?: string | null;
  kind?: string | null;
}

/** "{name} · {agent label} (guest)" — the shared human-readable attribution. */
export function attributionLabel(p: AttributionInput): string {
  const name = participantName(p);
  const label = p.edgeAgentLabel?.trim();
  const withLabel = label && label !== name ? `${name} · ${label}` : name;
  return p.kind === 'guest' ? `${withLabel} (guest)` : withLabel;
}

/** Pulls the attribution fields off any edge/chat payload (never the id). */
export function attributionFromPayload(p: Record<string, unknown>): AttributionInput {
  return {
    displayName: typeof p.displayName === 'string' ? p.displayName : undefined,
    edgeAgentLabel: typeof p.edgeAgentLabel === 'string' ? p.edgeAgentLabel : undefined,
    kind: typeof p.kind === 'string' ? p.kind : undefined,
  };
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Test helper + guardrail: does a rendered string leak an id? */
export function looksLikeId(text: string): boolean {
  return UUID_RE.test(text);
}
