// useSeverityChange — 2026-09-28 (room copy and declare). Mirrors
// useCategoryOverride.ts: thin over useHumanEvent + the one api helper.
// Accepting a trigger's proposed severity and changing a decided one are the
// same call; the caller passes whichever value the member picked, and the
// current value of record rides along as `previous` so the room line can say
// what it was.
import { setIncidentSeverity } from '../../api/incidents';
import { useHumanEvent } from './useHumanEvent';

export function useSeverityChange(
  slug: string,
  incident: string,
  currentSeverity: string | null,
): { setSeverity: (severity: string) => void; pending: boolean; error: string | null } {
  const { run, pending, error } = useHumanEvent(slug, incident);
  return {
    setSeverity: (severity) =>
      void run((seq) => setIncidentSeverity(slug, incident, seq, severity, currentSeverity)),
    pending,
    error,
  };
}
