// war-room-url.ts — the ONE server-side builder for a war-room deep link
// (feature 20260905-104436-buzz-acp-integration, research.md R10).
//
// The `${webBaseUrl}/o/${slug}/incidents/${incidentId}` shape is inlined at
// sixteen sites across core-api today; those are deliberately left as they are
// (blast radius). Buzz's outbound templates and canvas section use this helper
// so every Buzz post links the same way, and so a `sub` fragment (the canvas
// tab) is built in one place.

/** Builds the absolute war-room URL, with an optional fragment such as `canvas`. */
export function warRoomUrl(
  webBaseUrl: string,
  slug: string,
  incidentId: string,
  sub?: string,
): string {
  const base = `${webBaseUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(incidentId)}`;
  return sub ? `${base}#${encodeURIComponent(sub)}` : base;
}
