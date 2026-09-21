// artifacts.ts — sharing a member-created artifact into the room from the web
// composer (feature 20260921-101054, FR-014, contracts/http.md: the existing
// `POST /o/:slug/incidents/:id/artifacts` route, unchanged; the composer now
// calls it for pastes). The wire body is core-api's `UploadArtifactInput`
// (`apps/core-api/src/artifacts/artifacts.service.ts`): `filename`,
// `contentType`, `dataBase64`. The server applies the upload policy
// (`libs/artifacts/src/policy.ts`) as the source of truth; the composer
// pre-checks the same limits for a fast, friendly inline error.
import { fetchJson, incidentPath } from './client';

export interface ShareArtifactInput {
  /** Display name, e.g. `paste-2026-09-21T10-11-12.txt`. */
  name: string;
  /** A policy-allowed content type (`text/plain`, `image/png`, …). */
  contentType: string;
  /** The bytes, base64-encoded (no data-URL prefix). */
  base64: string;
  /**
   * Reserved for a caption: NOT sent on the wire today, because the server's
   * `UploadArtifactInput` has no such field and a caption belongs on the
   * chat message that carries the attachment, not on the artifact row.
   */
  description?: string;
}

/** The 201 body (`SharedArtifactResult` in core-api). */
export interface SharedArtifact {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: string;
  sharer: { displayName: string; initials: string; kind: string };
  sharedAt: string;
}

export function shareArtifact(
  slug: string,
  incident: string,
  input: ShareArtifactInput,
): Promise<SharedArtifact> {
  return fetchJson(`${incidentPath(slug, incident)}/artifacts`, {
    method: 'POST',
    body: { filename: input.name, contentType: input.contentType, dataBase64: input.base64 },
  });
}
