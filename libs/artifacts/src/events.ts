// events.ts — the event-sourced record of a shared artifact (feature 025,
// FR-008). A successful, policy-passing upload appends ONE `artifact.shared`
// event to the incident timeline; there is intentionally NO `artifact.rejected`
// event — a rejected upload shares nothing (SC-003) and is captured only by the
// global AuditInterceptor. Pure `{ type, payload }` factory (mirrors the
// libs/edge-consolidation builder style); the caller appends under optimistic
// concurrency. `humanActorId` is stamped from the VERIFIED session, never input.

import type { SharedArtifact } from './types';

export const ARTIFACT_EVENT_TYPES = {
  shared: 'artifact.shared',
} as const;

export type ArtifactEventType = (typeof ARTIFACT_EVENT_TYPES)[keyof typeof ARTIFACT_EVENT_TYPES];

export interface BuiltArtifactEvent {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Build the `artifact.shared` timeline event from resolved metadata. The
 * attribution fields (feature 024) are flattened onto the payload so every
 * downstream reader shows a name + initials, never a raw id. `storageKey` +
 * `sha256` ride along for the open endpoint but are dropped by the projection
 * before anything reaches a client.
 */
export function artifactSharedEvent(input: SharedArtifact): BuiltArtifactEvent {
  return {
    type: ARTIFACT_EVENT_TYPES.shared,
    payload: {
      artifactId: input.artifactId,
      incidentId: input.incidentId,
      tenantId: input.tenantId,
      filename: input.filename,
      contentType: input.contentType,
      size: input.size,
      sha256: input.sha256,
      storageKey: input.storageKey,
      safeRenderMode: input.safeRenderMode,
      // attribution (feature 024) — a name + initials, NEVER a raw id.
      humanActorId: input.sharer.humanActorId,
      agentInstanceId: input.sharer.agentInstanceId,
      edgeAgentLabel: input.sharer.edgeAgentLabel,
      displayName: input.sharer.displayName,
      initials: input.sharer.initials,
      kind: input.sharer.kind,
      at: input.sharedAt,
      // The file's own words, bounded, when the type is text-like — what
      // makes a shared summary findable by search (2026-09-13). Omitted, not
      // null, when there is none, so older readers see the same shape.
      ...(input.textExcerpt ? { textExcerpt: input.textExcerpt } : {}),
    },
  };
}

/** Type guard: is this timeline event an `artifact.shared`? */
export function isArtifactShared(e: { type?: string }): boolean {
  return e?.type === ARTIFACT_EVENT_TYPES.shared;
}
