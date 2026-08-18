# Contract: automatic service→repository mapping

**Revision note (2026-08-18)**: corrected after the senior design review found the original draft's storage target (Org Memory as the structured store) doesn't fit the real schema, the repo-enumeration mechanism ("reuses the already-adopted GitHub plugin's repo-browsing tools") doesn't exist yet, and "the organization's known services" referenced an entity that isn't in the data model. See `research.md` D6.

## Trigger — unchanged, re-confirmed

Fired from `GithubInstallationController`'s callback success path (`apps/core-api/src/integrations/github-installation.controller.ts:184`, confirmed real — redirects to `integrationsPageUrl(slug, 'connected')`) immediately after the redirect is issued — fire-and-forget. Read-only against GitHub; no incident or company data touched (Clarification session Q2).

## Storage — corrected to the real mechanism

### Authoritative: `ConfigStore`, via the already-existing `IntegrationsService.patchConfig()`

Extends the REAL existing `repoMappings` shape (confirmed: `{ service: string; owner: string; repo: string }`, read at `apps/core-api/src/triggers/github-webhook.controller.ts:145`) — **not** a new Org Memory entity:

```ts
RepoMappingEntrySchema = z.object({
  service: z.string(),          // corrected — not serviceId; matches the real existing field name
  owner: z.string(),
  repo: z.string(),
  path: z.string().optional(),  // NEW — no existing entry has this
  provenance: z.enum(['manual', 'automatic']),  // NEW
  status: z.enum(['confirmed', 'pending-confirmation']),  // NEW
  confidence: z.number().min(0).max(1).optional(), // NEW, automatic entries only
});
```

Written via `IntegrationsService.patchConfig()` (confirmed real — a deliberately generic, merge-preserving partial-config update, built for exactly this kind of additive field growth on a connection's non-secret config; NOT a new write path).

### Citable mirror: `OrgMemoryEntry` (satisfies FR-017, corrected to use fields that actually exist)

A second, separate write — a human-readable SUMMARY only, not the structured mapping (which stays in `ConfigStore` above, since `OrgMemoryEntry` has no JSON payload column, confirmed against `libs/persistence/prisma/schema.prisma:991-1021`):

```ts
{
  subjectType: 'service',                                    // already-valid enum member
  subjectKey: service,                                        // the service name
  tags: [owner, repo],
  title: `${service} → ${owner}/${repo}`,
  summary: `Automatically mapped to ${owner}/${repo}${path ? `/${path}` : ''}.`,
  confidence: status === 'confirmed' ? 'established' : 'unconfirmed', // the EXISTING enum already fits — no new vocabulary
  status: 'active',
}
```

## Write-path invariant (FR-016) — corrected to the real store

Before `patchConfig()`-writing a `provenance:'automatic'` entry for a `service`, the write path MUST check the connection's existing `repoMappings` array for a `provenance:'manual'` (or legacy/provenance-less, treated as manual for safety) entry for that same `service` and skip — never overwrite. Same-store, same-array check, not a cross-store reconciliation.

## Repository enumeration — corrected, this is genuinely new work

**The original draft's claim that this "reuses the already-adopted GitHub plugin's repo-browsing tools" was wrong.** `libs/signals/src/plugins/github/github.plugin.ts:52-104`'s existing operations (`searchCode`, `getFileContents`, `listCommits`, `listPullRequests`, `getPullRequest`, `diffCommit`, `getBlame`, `correlateDeploy`) all require an explicit `owner`+`repo` already known — none can list "what repositories does this installation have."

**What genuinely does exist and should be reused instead**: `IntegrationsService`'s internal GitHub App installation-token client (used today by `fetchInstallationOrgLogin()`) already calls the GitHub App's `GET /installation/repositories` endpoint successfully — verified LIVE this session against `landfalls-ai/landfalls-incident-response` (200, all 4 org repos returned). The correct implementation adds a NEW `github.plugin.ts` operation (e.g. `listInstallationRepositories`) backed by that SAME already-proven internal client, rather than a new hand-rolled HTTP call. This is real, new plugin surface — flagged honestly as such, not described as pure reuse.

## "Known services" — honestly left open, not resolved here

No `Service` entity exists in `libs/persistence/prisma/schema.prisma` and no services module exists in `apps/core-api/src`. Candidate default (recorded, not decided): the distinct `entity.id` values of kind `'service'` observed across the tenant's own incident history. `/speckit-tasks` MUST make and record this decision explicitly before an implementation task can be written against it — this contract does not assert a data source that doesn't exist.

## `ConnectedPlugin` widening (research D9, corrected)

```ts
// libs/signals/src/registry/registry.ts:31-40 (corrected line range)
export interface ConnectedPlugin {
  source: string;
  operations: OperationDescriptor[];
  connectionId?: string;
  label?: string;
  accountId?: string;
  contextHint?: string; // NEW
}
```

**Corrected assembly point**: `contextHint` is populated in `TenantPluginRegistry.listFor()` (`apps/core-api/src/signals/tenant-plugin-registry.ts:88`, confirmed real) — NOT the base `PluginRegistry.list()` (`registry.ts:62-67`), which only returns `{source, operations}` and is not where `connectionId`/`label`/`accountId` are attached either.

**Corrected consumption point**: `opening-context.ts`'s `deriveOpeningNarrative(rows)` (`opening-context.ts:71`, confirmed genuinely pure — timeline rows only, by design) does NOT read `contextHint` on its own. Its caller, `DiagnosisService.loadOpeningNarrative()`/`startRun()` (`diagnosis.service.ts:182-190,330-337`), must be widened to also fetch `TenantPluginRegistry.listFor()`'s result and pass any `contextHint`s through a NEW optional parameter on a widened `deriveOpeningNarrative` signature. This is real, scoped work inside `apps/core-api/src/diagnosis/*` — not something that already happens.

`contextHint` is folded into the narrative/entityHint text only — **never** assigned into `ctx.scope`, preserving the file's confirmed-real prompt-injection-proof invariant (`opening-context.ts:15-21`'s own header comment, and `widenResourcesForConfiguredSources`'s no-text-input signature, both re-verified directly). This is the previously-deferred fix research D15 (`specs/20260818-github-repo-integration/research.md`) named "T044" (confirmed that spec/research file and its T044 task entry, `specs/20260818-github-repo-integration/tasks.md:175`, exist and say what's cited).
