// ExclusionNote.tsx — 20260826-org-metrics-clarity FR-001/FR-007. The Overview
// stat tiles apply an undisclosed filter (demo + self-monitoring incidents
// dropped from every metric, `isExcludedFromMetrics` — feature 036 FR-013 /
// feature 040 FR-015). This renders the disclosure the issue (#1444) asked
// for: a visible, always-discoverable note next to the tiles stating the
// filter is in effect, showing the actual excluded count rather than a
// generic policy statement (spec.md FR-001/S5) so a reader who compares
// against the Incidents tab can reconcile the numbers without guessing.
//
// Extracted into its own small, pure, exported component (rather than
// inlined into OrgDashboardPage.tsx's render) specifically so it is directly
// unit-testable: `apps/web/jest.config.ts` runs `testEnvironment: 'node'`
// (no jsdom), and OrgDashboardPage's own stat block sits behind an async
// `metrics &&` guard plus several sibling panels — the same testability gap
// `apps/web/src/features/grandbo/GrandboPage.test.tsx` works around for its
// own page by testing the page's synchronous states, not a fully-loaded
// render. A pure, prop-driven component sidesteps the gap entirely.
//
// Edge case (spec.md): when the org has recorded zero demo/self-monitoring
// incidents ever, rendering "N incidents excluded" would misleadingly imply
// something was just filtered out of THIS view. Reasonable default (spec.md
// Edge Cases): render nothing at all when the count is zero.
//
// specs/20261018-ui-overhaul (T051, review "Home"): the note was a grey
// sentence under the tiles. It is now an InfoTip beside the KPI row, so the
// page keeps its numbers loud and the disclosure stays one hover away. It still
// states the real count (FR-001/S5), because a reader reconciling against the
// Incidents tab needs the number, not only the policy.

import React from 'react';
import { InfoTip } from '@landfall/warroom-ui';

export interface ExclusionNoteProps {
  /** From `OrgMetrics.excludedIncidentCount` — the org's current demo +
   * self-monitoring incident count, already excluded from every stat tile. */
  excludedIncidentCount: number;
}

/** The InfoTip's sentence for a count, or `null` when nothing was excluded. */
export function exclusionNoteText(excludedIncidentCount: number): string | null {
  if (excludedIncidentCount <= 0) return null;
  const noun = excludedIncidentCount === 1 ? 'incident' : 'incidents';
  return `Excludes ${excludedIncidentCount} demo and self-monitoring ${noun}.`;
}

/**
 * Renders nothing when `excludedIncidentCount` is `0` (Edge Case: an org with
 * no excluded incidents ever should not imply a filter just ran on this
 * view). Otherwise an InfoTip that states the policy AND the actual count.
 */
export function ExclusionNote({
  excludedIncidentCount,
}: ExclusionNoteProps): React.ReactElement | null {
  const text = exclusionNoteText(excludedIncidentCount);
  if (text === null) return null;
  return <InfoTip label="About these totals">{text}</InfoTip>;
}
