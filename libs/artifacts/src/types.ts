// types.ts — the shared-artifact vocabulary (feature 025). Pure TS: no NestJS,
// no DB, no transport. An artifact shared into a war room is event-sourced (an
// `artifact.shared` timeline event); the metadata below IS that event payload,
// and `ArtifactView` is the projection the room renders. Bytes live in the
// object store (keyed by content address) — never here.

/** Participant kind — drives how a name is sourced + shown (feature 024). */
export type { ParticipantKind } from '@landfall/edge-consolidation';
import type { ParticipantKind } from '@landfall/edge-consolidation';

/**
 * How the web opens an artifact safely (classified purely from the validated
 * contentType, never from the bytes/filename):
 * - `sandboxed-iframe` — active content (HTML/SVG): rendered inertly in a
 *   locked-down iframe (no scripts, no same-origin) served under a deny-all CSP.
 * - `inline`           — image/PDF: shown directly (still nosniff + CSP-served).
 * - `text`             — text/csv/json: rendered as ESCAPED text.
 * - `markdown`         — feature 115: rendered WITH formatting applied, via
 *   the same `sandboxed-iframe` mechanism above (Markdown is converted to an
 *   HTML string client-side and routed through that already-audited path —
 *   never `dangerouslySetInnerHTML` into the React tree directly).
 * - `download`         — anything else: offered for download, never rendered.
 */
export type SafeRenderMode = 'sandboxed-iframe' | 'inline' | 'text' | 'markdown' | 'download';

/**
 * Who shared the artifact (feature 024). Resolved server-side at write time from
 * the VERIFIED session — `displayName`/`initials` are stamped on the event so
 * every reader (web, CLI, postmortem) shows a name, NEVER the raw humanActorId.
 */
export interface SharerIdentity {
  /** Verified session subject (member id or `guest:<uuid>`). Attribution key, not shown raw. */
  humanActorId: string;
  /** Present when an edge agent shared it. */
  agentInstanceId?: string;
  /** The agent's label, when applicable. */
  edgeAgentLabel?: string;
  /** Resolved human name — never a UUID. */
  displayName: string;
  /** Initials glyph derived from displayName. */
  initials: string;
  kind: ParticipantKind;
}

/**
 * The full metadata for one shared artifact — the `artifact.shared` event
 * payload. `storageKey`/`sha256` are internal (never returned to clients raw);
 * the projection drops them and derives `openUrl` from `artifactId`.
 */
export interface SharedArtifact {
  /** Server-issued UUID; stable public handle used in URLs + the projection. */
  artifactId: string;
  /** Incident this was shared into (scope boundary). From the route, not the body. */
  incidentId: string;
  /** Owning tenant (RLS + object-key prefix). Server-derived. */
  tenantId: string;
  /** Sanitized DISPLAY label only. Untrusted — never a key, never an instruction. */
  filename: string;
  /** Allowlisted, validated MIME type. Drives safeRenderMode. */
  contentType: string;
  /** Byte length; ≤ MAX_ARTIFACT_BYTES. */
  size: number;
  /** Content address (sha256 hex) of the bytes; integrity + dedupe. */
  sha256: string;
  /** `tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}`. Internal. */
  storageKey: string;
  /** Classified from contentType. */
  safeRenderMode: SafeRenderMode;
  /** Attribution (feature 024): a name + initials, never a raw id. */
  sharer: SharerIdentity;
  /** ISO-8601 timestamp; also the timeline ordering. */
  sharedAt: string;
  /** A bounded excerpt of a text-like file's words, so `search_context`
   * reaches inside the file (2026-09-13). Absent for binary/html types.
   * Untrusted data, like every other shared text. */
  textExcerpt?: string;
}

/** A minimal timeline event shape the projection reads (subset of TimelineEventDto). */
export interface ArtifactTimelineEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/**
 * The read model the room renders. `storageKey`/`sha256` stay server-side; the
 * open endpoint is reached via `openUrl`. `filename` is disambiguated when two
 * artifacts collide on the same display name.
 */
export interface ArtifactView {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: SafeRenderMode;
  sharer: Pick<SharerIdentity, 'displayName' | 'initials' | 'kind'>;
  sharedAt: string;
  /** The core-api open endpoint for this artifactId (safe-fetch of the bytes). */
  openUrl: string;
}
