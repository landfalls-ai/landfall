// projectArtifacts — fold `artifact.shared` events (feature 025) into a render
// model for the participants'/sub-investigation window. Mirrors
// projectEdgeWidgets: a pure fold over the timeline the room already polls, so
// a shared artifact appears live (via the existing realtime push) with the
// sharer attributed by name + initials — NEVER a raw id (feature 024). The
// bytes are fetched separately, on open, through the safe-fetch endpoint.

// feature 115: 'markdown' added — rendered WITH formatting applied, via the
// same sandboxed-iframe mechanism ArtifactCard.tsx already uses for HTML.
export type SafeRenderMode = 'sandboxed-iframe' | 'inline' | 'text' | 'markdown' | 'download';
export type { ParticipantKind } from '../api/warroom';
import type { ParticipantKind } from '../api/warroom';

export interface ArtifactVM {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: SafeRenderMode;
  displayName: string;
  initials: string;
  kind: ParticipantKind;
  /** Feature 20260817-095429 (FR-001): the uploading session's agent label,
   * when the artifact came through an edge agent (`artifact.shared` payloads
   * carry it since feature 025). */
  edgeAgentLabel?: string;
  sharedAt: string;
  /** Server path of the safe-fetch open endpoint (API_BASE + auth added at fetch time). */
  openUrl: string;
}

interface ArtifactEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** All shared artifacts, optionally narrowed to one participant's window. */
export function projectArtifacts(
  events: ArtifactEvent[],
  slug: string,
  incident: string,
  humanActorId?: string,
): ArtifactVM[] {
  const seen = new Set<string>();
  return events
    .filter((e) => e.type === 'artifact.shared')
    .filter((e) => !humanActorId || String(e.payload.humanActorId ?? '') === humanActorId)
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .reduce<ArtifactVM[]>((acc, e) => {
      const p = e.payload;
      // collapse identical bytes (same content address) to one entry
      const sha = String(p.sha256 ?? '');
      if (sha && seen.has(sha)) return acc;
      if (sha) seen.add(sha);
      const artifactId = String(p.artifactId ?? '');
      acc.push({
        artifactId,
        filename: String(p.filename ?? 'artifact'),
        contentType: String(p.contentType ?? 'application/octet-stream'),
        size: Number(p.size ?? 0),
        safeRenderMode: (p.safeRenderMode as SafeRenderMode) ?? 'download',
        displayName: String(p.displayName ?? 'Someone'),
        initials: String(p.initials ?? '??'),
        kind: (p.kind as ParticipantKind) ?? 'member',
        edgeAgentLabel: typeof p.edgeAgentLabel === 'string' && p.edgeAgentLabel ? p.edgeAgentLabel : undefined,
        sharedAt: String(p.at ?? e.occurredAt ?? ''),
        openUrl: `/o/${slug}/incidents/${incident}/artifacts/${artifactId}/open`,
      });
      return acc;
    }, []);
}

/** Human-readable byte size for the list row. */
export function humanArtifactSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
