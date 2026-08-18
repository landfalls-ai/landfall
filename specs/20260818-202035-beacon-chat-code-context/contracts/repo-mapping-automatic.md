# Contract: automatic service→repository mapping

## Trigger

Fired from `GithubInstallationController`'s callback success path (`apps/core-api/src/integrations/github-installation.controller.ts`) immediately after the 302 redirect is issued to `integrationsPageUrl(slug, 'connected')` — fire-and-forget, does not delay or depend on the redirect response. Read-only against GitHub (repo browse/search tools already in `libs/signals/src/plugins/github/github.plugin.ts`); no incident or company data is touched (Clarification session Q2).

## Org Memory entry shape (extends the existing manual-mapping shape)

```ts
ServiceRepoMappingEntrySchema = z.object({
  serviceId: z.string(),
  owner: z.string(),
  repo: z.string(),
  path: z.string().optional(),          // monorepo sub-path, if applicable
  provenance: z.enum(['manual', 'automatic']),
  status: z.enum(['confirmed', 'pending-confirmation']),
  confidence: z.number().min(0).max(1).optional(), // present only for provenance:'automatic'
});
```

`provenance:'manual'` entries are always `status:'confirmed'` (unchanged from today). `provenance:'automatic'` entries are `status:'confirmed'` only above the confidence threshold (exact value: a Phase 2 task decision, not fixed here), else `'pending-confirmation'`.

## Write-path invariant (FR-016)

Before writing an `automatic` entry for a `serviceId`, the write path MUST check for an existing `manual` entry for that same `serviceId` and skip (never overwrite) if one exists. This is a read-then-conditionally-write path, not a race-free upsert — acceptable here because the automatic pass runs once per GitHub connection event (not concurrently with itself), unlike the diagnosis-run race `withRunStartLock` was built to close.

## `ConnectedPlugin` widening (research D15)

```ts
// libs/signals/src/registry/registry.ts
export interface ConnectedPlugin {
  source: string;
  operations: OperationDescriptor[];
  connectionId?: string;
  label?: string;
  accountId?: string;
  contextHint?: string; // NEW — plain text, folded into opening-context.ts's narrative only
}
```

`opening-context.ts` reads `contextHint` (when present) and appends it to the narrative/entityHint text it already builds — **never** assigns it into `ctx.scope`, preserving that file's existing prompt-injection-proof invariant (the narrative only shapes the prompt's framing sentence; it cannot expand what the model is authorized to query). This is the exact, previously-deferred fix research D15 (`specs/20260818-github-repo-integration/research.md`) called "T044."
