// useAdvanceStage — feature 20260818 (incident-lifecycle-workflows). Mirrors
// useResolveIncident.ts exactly: thin over useHumanEvent + the api helper.
import { advanceStage } from '../../api/incidents';
import { useHumanEvent } from './useHumanEvent';
import type { LifecycleStage } from '../../api/incidents';

export function useAdvanceStage(
  slug: string,
  incident: string,
): { advance: (stage: LifecycleStage) => void; pending: boolean; error: string | null } {
  const { run, pending, error } = useHumanEvent(slug, incident);
  return {
    advance: (stage) => void run((seq) => advanceStage(slug, incident, seq, stage)),
    pending,
    error,
  };
}
