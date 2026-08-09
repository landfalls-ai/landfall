# Data Model: GitHub deployments + workflow runs as a change source

No database schema changes (no migration). This story's data model is configuration shape + the
in-memory read contract, both additive to #285's model.

## Entities

### GitHub connection config (stored via the existing `IntegrationConfigValues` bag)

| Field | Type | Notes |
|---|---|---|
| `token` | secret | PAT or GitHub App installation token; bearer-auth for every REST call. |
| `entityRepoMap` | text (JSON-encoded) | `{ [entityId: string]: "owner/repo" }`. Administrator-authored; absent entries mean "not connected" for that entity (FR-005/FR-006). Parsed and validated by the adapter, not the framework. |

### `GitHubDeployWindowAnswer` (the discriminator #285's `RawResult.raw` carries, additive)

| Field | Type | Notes |
|---|---|---|
| `answeredBy` | `'deployment' \| 'workflow-run'` | Which GitHub API answered (FR-008). |
| `payload` | GitHub's raw JSON for the matched deployment or workflow run | Verbatim, unmodified (FR-009) — environment/timestamp fields are whatever GitHub returned. |

This is nested inside the existing `RawResult.raw`, not a replacement for it — `RawResult.source`
remains `'github'`, `RawResult.operation` names which GitHub endpoint was actually called.

## Relationships

```
Organization ──configures──▶ GitHubIntegrationAdapter connection
                                   │ (token, entityRepoMap)
                                   │
                                   │ resolved via TenantCredentialResolver
                                   │ (SOURCE_TO_INTEGRATION: github → github, extending #285)
                                   ▼
EntityRef ──looked up in entityRepoMap──▶ {owner, repo} (or: no entry → not-connected, FR-006)
                                                │
                                                ▼
                                    GitHubChangeSource.getChanges(entity, window, ctx)
                                                │
                              deployments in window? ──yes──▶ answeredBy: 'deployment'
                                                │no
                                                ▼
                              workflow runs in window? ──yes──▶ answeredBy: 'workflow-run'
                                                │no
                                                ▼
                                    answered, no changes found
```

Failure at any GitHub call (rate limit, outage, auth failure) short-circuits to the `degraded`
`ChangeReadOutcome` defined by #285, before any "no changes" conclusion is reached.

## No new persisted state

- No new Prisma model, table, or column — `entityRepoMap` lives inside the existing
  `integration_configs` row's JSON config value (041), like every other adapter's config fields.
- No new timeline event type — `change.detected` is unchanged (inherited from #285).
- No new secret-storage mechanism — the `token` field routes through the same `SecretsBackend`
  every `type: 'secret'` field already uses.
