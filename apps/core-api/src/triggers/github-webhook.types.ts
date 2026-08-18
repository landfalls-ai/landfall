// github-webhook.types.ts — shared shapes for the GitHub App webhook path
// (feature 20260818, US6). Kept separate from `triggers.types.ts` because
// these are GitHub-specific transient shapes, not the cross-source
// `NormalizedTrigger` vocabulary.

/** The four event types this feature routes to an incident trigger
 * (contracts/github-incident-trigger.md's routing table) — a curated subset
 * of everything GitHub can deliver, per FR-017. `installation` and
 * `installation_repositories` are handled separately as connection-state
 * events (research D8), never as trigger events. */
export type GithubTriggerEventType =
  | 'code_scanning_alert'
  | 'secret_scanning_alert'
  | 'dependabot_alert'
  | 'workflow_run_failed';

/** The tenant + connection a verified delivery's `installation.id` resolved
 * to — what the guard attaches, what the controller/service consume. */
export interface GithubTriggerOrg {
  id: string; // tenantId
  slug: string;
  connectionId: string;
}
