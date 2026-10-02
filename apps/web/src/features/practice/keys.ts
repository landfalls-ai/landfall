// keys.ts — the TanStack Query keys of the Demo sandbox, in one place so the
// button, the dialog and the room's guide card invalidate each other's data
// without importing each other.
export const practiceStatusKey = (slug: string): unknown[] => ['practice-status', slug];
export const practiceCatalogKey = (slug: string): unknown[] => ['practice-catalog', slug];
export const practiceRunByIncidentKey = (slug: string, incidentId: string): unknown[] => [
  'practice-run-by-incident',
  slug,
  incidentId,
];
/** The Incidents page's own list (`OrgDashboardPage`), refreshed when a demo room appears or closes. */
export const orgIncidentsKey = (slug: string): unknown[] => ['org-incidents', slug];
