// useMarkApplied — suggest-only remediation, 2026-09-28. Recording that a
// person applied a suggestion outside Landfall, from the chat row or the
// canvas Suggestions section, for Beacon's suggestions and any agent's alike.
// Mirrors useAdvanceStage/useResolveIncident: thin over useHumanEvent + the api
// helper, so both hosts (web, Edge) wire one call instead of each building its
// own. It resolves `true` once recorded so the inline form can close, `false`
// when the server refused it (the form stays open and says so).
import { markAppliedExternally, type MarkAppliedInput } from '../../api/incidents';
import { useHumanEvent } from './useHumanEvent';

export type { MarkAppliedInput };

/** The handler shape the panels take. `false` means "not recorded"; anything
 * else (including a plain `void` test double) closes the form. */
export type MarkAppliedHandler = (input: MarkAppliedInput) => Promise<boolean> | boolean | void;

export function useMarkApplied(
  slug: string,
  incident: string,
): { record: (input: MarkAppliedInput) => Promise<boolean>; pending: boolean; error: string | null } {
  const { run, pending, error } = useHumanEvent(slug, incident);
  return {
    record: (input) => run((seq) => markAppliedExternally(slug, incident, seq, input)),
    pending,
    error,
  };
}
