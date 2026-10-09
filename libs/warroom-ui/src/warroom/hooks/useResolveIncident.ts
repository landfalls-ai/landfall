// useResolveIncident — feature 20260817-095429 (FR-007/FR-008): resolve and
// reopen, shared by the war-room header and the Status page so both surfaces
// behave identically. Thin over useHumanEvent + the api helpers.
import { reopenIncident, resolveIncident } from '../../api/incidents';
import { useHumanEvent } from './useHumanEvent';

export function useResolveIncident(
  slug: string,
  incident: string,
): { resolve: (note?: string) => void; reopen: () => void; pending: boolean; error: string | null } {
  const { run, pending, error } = useHumanEvent(slug, incident);
  return {
    resolve: (note) => void run((seq) => resolveIncident(slug, incident, seq, note)),
    reopen: () => void run((seq) => reopenIncident(slug, incident, seq)),
    pending,
    error,
  };
}
