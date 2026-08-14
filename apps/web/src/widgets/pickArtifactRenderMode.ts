// pickArtifactRenderMode.ts — feature 115 (US1). WHICH render mode an
// artifact actually gets, as a pure function — extracted from `ArtifactCard`
// so it stays unit-testable without dragging in the Vite-only api client
// (`ArtifactCard.tsx` itself calls `fetchArtifactBlob`), matching
// `shadowBadge.ts`'s/`otherInvestigators.ts`'s own established reason for
// living in a standalone module.
//
// The decision reads `contentType` directly, not solely the stored
// `safeRenderMode` — so a HISTORICAL artifact (shared before this feature
// shipped, with `safeRenderMode: 'text'` already stamped immutably on its
// event) still renders as Markdown today (research.md R2).

const MARKDOWN_CONTENT_TYPE = 'text/markdown';

export type ArtifactRenderMode = 'sandboxed-iframe' | 'inline' | 'text' | 'markdown' | 'download';

export function pickArtifactRenderMode(contentType: string, storedSafeRenderMode: ArtifactRenderMode): ArtifactRenderMode {
  if (contentType === MARKDOWN_CONTENT_TYPE) return 'markdown';
  return storedSafeRenderMode;
}
