// fingerprint.ts — duplicate suppression (FR-009, data-model.md §10,
// research.md Decision 8). The fingerprint deliberately excludes magnitude —
// a regression that deepens between runs is still the SAME regression, not a
// new one — and is embedded as an invisible HTML-comment marker that survives
// human edits to the issue body above it.
import type { StepTransition } from './funnels';

/** `${funnelId}:${from}>${to}` — no magnitude, so a worsening regression
 * doesn't spuriously re-file as "new". */
export function fingerprint(transition: StepTransition): string {
  return `${transition.funnelId}:${transition.from}>${transition.to}`;
}

const MARKER_PREFIX = 'lf-analytics-regression';

/** Renders the invisible marker embedded at the top of every automated issue body. */
export function renderMarker(fp: string): string {
  return `<!-- ${MARKER_PREFIX}: ${fp} -->`;
}

/** Extracts the fingerprint from a rendered marker (or an issue body
 * containing one), or `null` if no marker of ours is present. Exact-match —
 * this is what makes duplicate suppression robust to a human retitling or
 * editing the human-readable prose around it. */
export function parseMarker(body: string): string | null {
  const re = new RegExp(`<!--\\s*${MARKER_PREFIX}:\\s*([^\\s]+?)\\s*-->`);
  const match = re.exec(body);
  return match ? match[1] : null;
}

/** True when `body` contains the marker for exactly this fingerprint. */
export function bodyMatchesFingerprint(body: string, fp: string): boolean {
  return body.includes(renderMarker(fp));
}
