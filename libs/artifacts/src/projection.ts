// projection.ts — fold `artifact.shared` events into the room's read model
// (feature 025, FR-002/FR-003). Pure + total: a deterministic function of the
// event list — replayable, unit-testable, no I/O. Drops the internal
// `storageKey`/`sha256`, derives `openUrl`, collapses identical bytes, and
// disambiguates duplicate display names so members can tell artifacts apart.

import { isArtifactShared } from './events';
import type {
  ArtifactTimelineEvent,
  ArtifactView,
  ParticipantKind,
  SafeRenderMode,
} from './types';

export interface ProjectArtifactsOptions {
  /** Narrow to one participant's sub-investigation window (by humanActorId). */
  humanActorId?: string;
  /**
   * Build the open URL for an artifact. Defaults to an incident-relative path;
   * core-api overrides it with the `/o/:slug/...` absolute path (contract).
   */
  openUrlFor?: (artifactId: string, incidentId: string) => string;
}

const defaultOpenUrl = (artifactId: string, incidentId: string): string =>
  `/incidents/${incidentId}/artifacts/${artifactId}/open`;

/**
 * Project all `artifact.shared` events (optionally narrowed to one participant)
 * into `ArtifactView[]`, ordered by seq ascending (newest surfaced last).
 * Identical bytes (same `sha256`) shared more than once collapse to a single
 * entry; artifacts that then share a `filename` are disambiguated with a short
 * content-hash suffix.
 */
export function projectArtifacts(
  events: ArtifactTimelineEvent[],
  options: ProjectArtifactsOptions = {},
): ArtifactView[] {
  const openUrlFor = options.openUrlFor ?? defaultOpenUrl;

  interface Raw {
    seq: number;
    artifactId: string;
    incidentId: string;
    filename: string;
    contentType: string;
    size: number;
    sha256: string;
    safeRenderMode: SafeRenderMode;
    displayName: string;
    initials: string;
    kind: ParticipantKind;
    sharedAt: string;
  }

  const seenSha = new Set<string>();
  const raws: Raw[] = [];

  events
    .filter((e) => isArtifactShared(e))
    .filter(
      (e) =>
        !options.humanActorId ||
        String(e.payload.humanActorId ?? '') === options.humanActorId,
    )
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .forEach((e) => {
      const p = e.payload;
      const sha256 = String(p.sha256 ?? '');
      // Collapse identical bytes to the first sharing (dedupe by content address).
      if (sha256 && seenSha.has(sha256)) return;
      if (sha256) seenSha.add(sha256);
      raws.push({
        seq: e.seq ?? 0,
        artifactId: String(p.artifactId ?? ''),
        incidentId: String(p.incidentId ?? ''),
        filename: String(p.filename ?? 'artifact'),
        contentType: String(p.contentType ?? 'application/octet-stream'),
        size: Number(p.size ?? 0),
        sha256,
        safeRenderMode: (p.safeRenderMode as SafeRenderMode) ?? 'download',
        displayName: String(p.displayName ?? 'Someone'),
        initials: String(p.initials ?? '??'),
        kind: (p.kind as ParticipantKind) ?? 'member',
        sharedAt: String(p.at ?? e.occurredAt ?? ''),
      });
    });

  // Disambiguate duplicate display names (edge case: same-named artifacts).
  const nameCounts = new Map<string, number>();
  for (const r of raws) nameCounts.set(r.filename, (nameCounts.get(r.filename) ?? 0) + 1);

  return raws.map((r) => {
    const filename =
      (nameCounts.get(r.filename) ?? 0) > 1 && r.sha256
        ? disambiguate(r.filename, r.sha256)
        : r.filename;
    return {
      artifactId: r.artifactId,
      filename,
      contentType: r.contentType,
      size: r.size,
      safeRenderMode: r.safeRenderMode,
      sharer: { displayName: r.displayName, initials: r.initials, kind: r.kind },
      sharedAt: r.sharedAt,
      openUrl: openUrlFor(r.artifactId, r.incidentId),
    } satisfies ArtifactView;
  });
}

/** Insert a short content-hash suffix before the extension: `report (9f86d08).html`. */
function disambiguate(filename: string, sha256: string): string {
  const suffix = sha256.slice(0, 7);
  const dot = filename.lastIndexOf('.');
  if (dot > 0) return `${filename.slice(0, dot)} (${suffix})${filename.slice(dot)}`;
  return `${filename} (${suffix})`;
}
