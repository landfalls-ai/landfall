// incidentCategoryLabel.ts — 639-incident-classification (epic #639, stories
// #642/#643). A display label for an incident's classification
// (`IncidentState.category` / `IncidentView.category`,
// `apps/core-api/src/incidents/incident-events.ts`).
//
// Lives in `libs/warroom-ui` (not `apps/web`, and NOT importing
// `IncidentCategory`/`INCIDENT_CATEGORIES` from `@landfall/contracts`):
// `CategoryBadge` (`../warroom/CategoryBadge.tsx`) is the one component that
// renders a category, and it lives here — a label map an `apps/web`-local
// file could never be imported by. `apps/web` never imports server-side
// `@landfall/*` packages either way: there is no Vite alias for
// `@landfall/contracts`, so that import would fail at build/run time despite
// typechecking cleanly (see `../warroom/isDirectedAddress.ts`'s header for
// the fuller rationale and precedent). `OrgDashboardPage.tsx`'s `IncidentRow`
// imports `CategoryBadge` straight from `@landfall/warroom-ui`, the same way
// it already imports `Badge`/`severityTone` from here — it does not need its
// own copy of this map the way `alertSourceLabel.ts` is its own copy (that
// one labels a DIFFERENT enum that only `apps/web` renders directly, never
// through a shared component).
//
// Pure + exported so it is unit-testable without rendering anything.

const INCIDENT_CATEGORY_LABELS: Record<string, string> = {
  security: 'Security',
  infra: 'Infrastructure',
  app: 'Application',
};

/**
 * Human-readable label for a category value. Falls back to the raw value for
 * a category this map hasn't caught up to yet (a later feature widening the
 * vocabulary before this UI build is redeployed to recognize it) — additive,
 * so a new category never renders blank (spec.md Acceptance Scenario 2.4).
 */
export function incidentCategoryLabel(category: string): string {
  return INCIDENT_CATEGORY_LABELS[category] ?? category;
}

/** The explicit "no classification" label — never blank, never a guess. */
export const UNCLASSIFIED_LABEL = 'Unclassified';

/**
 * The category values `CategoryOverrideControl` offers, in display order.
 * Deliberately a local literal list (see file header) — the same three
 * starting values as `@landfall/contracts`'s `INCIDENT_CATEGORIES`, kept in
 * sync by `incidentCategoryLabel.test.ts` rather than by a shared import.
 */
export const INCIDENT_CATEGORY_OPTIONS = ['security', 'infra', 'app'] as const;
