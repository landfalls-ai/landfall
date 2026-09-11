// useCategoryOverride — 639-incident-classification (FR-006/FR-007). Mirrors
// useResolveIncident.ts exactly: thin over useHumanEvent + the one api
// helper. Confirming a suggestion as-is and overriding it to a different
// value are the SAME call — the caller passes whichever value the responder
// picked, including the one already shown as suggested.
import { setIncidentCategory } from '../../api/incidents';
import { useHumanEvent } from './useHumanEvent';

export function useCategoryOverride(
  slug: string,
  incident: string,
  currentCategory: string | null,
): { setCategory: (category: string) => void; pending: boolean; error: string | null } {
  const { run, pending, error } = useHumanEvent(slug, incident);
  return {
    setCategory: (category) =>
      void run((seq) => setIncidentCategory(slug, incident, seq, category, currentCategory)),
    pending,
    error,
  };
}
