// githubAuditFilter.ts — feature 20260818 (T036/T038): the pure predicate
// behind GitHubConnection.tsx's audit view. `GET /o/:slug/audit` returns
// EVERY provider's entries mixed together; this is the client-side filter
// down to `source = 'github'` — deliberately not a new backend endpoint
// (T036's own instruction: reuse the audit trail every SignalsService-
// routed plugin invocation already produces, not a parallel logging path).
//
// Two shapes of "a github entry" exist, both legitimately github's own
// activity and both worth showing in one list:
//   - `SignalsService.recordInvoke()` (apps/core-api/src/signals/
//     signals.service.ts) stamps `action: 'signal.invoke'`,
//     `targetId: '{source}:{operation}'` — a github call has
//     `targetId` starting `'github:'`.
//   - `GithubTriggerService.record()` (apps/core-api/src/triggers/
//     github.service.ts) stamps its own `action: 'github.incident.created'`
//     / `'github.delivery.duplicate'` directly, with no `targetId` at all.
//
// T038's regression guard: a call site that bypasses BOTH of these (routes
// a github-touching action through neither `signal.invoke` nor its own
// `github.*` action name) is invisible here — which is the same bar every
// other audit-completeness requirement in this codebase already accepts
// (the audit trail can only describe what actually called `audit.record()`).
import type { AuditLogEntry } from '../../api';

export function isGithubAuditEntry(entry: AuditLogEntry): boolean {
  if (entry.targetId?.startsWith('github:')) return true;
  if (entry.action?.startsWith('github.')) return true;
  return false;
}

export function filterGithubAuditEntries(entries: AuditLogEntry[]): AuditLogEntry[] {
  return entries.filter(isGithubAuditEntry);
}
