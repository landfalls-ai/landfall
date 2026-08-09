# Research: GitHub deployments + workflow runs as a change source

## Decision 1 — Credential shape and where it lives

**Decision**: `GitHubIntegrationAdapter`'s `configSchema` carries a single `token` secret field
(accepting either a classic/fine-grained PAT or a GitHub App installation token — both authenticate
identically as a bearer token against the REST API) plus a `entityRepoMap` text field holding a
JSON-encoded `{ [entityId: string]: "owner/repo" }` object, authored by the administrator.

**Rationale**: This is the smallest change that satisfies FR-005 ("no inferred mapping") without
inventing new storage. `ConfigField` (`libs/integrations/src/types.ts`) only supports scalar
`text`/`secret`/`url`/`select` fields — there is no structured/table field type, and adding one
would be new framework surface for a single adapter's needs. A JSON-encoded `text` field is
consistent with how `IntegrationConfigValues` is already an untyped `Record<string, unknown>` bag;
the adapter (not the framework) is responsible for parsing and validating it, exactly as
`AwsIntegrationAdapter.readAwsConnection` parses its own multi-field, mode-dependent shape today.

**Alternatives considered**:
- A new Prisma table (`github_repo_mappings`) — rejected: this story is explicitly zero-migration
  (spec Assumptions), and a single JSON blob on the existing connection config is sufficient for
  the mapping's actual shape (a flat dictionary).
- Per-entity mapping entered through a *new* wizard concept (a repeatable "row" field type) —
  rejected as unjustified `ConfigField` framework growth for one adapter; revisit only if a second
  adapter needs the same shape.

## Decision 2 — The `verify()` endpoint

**Decision**: `verify()` calls `GET https://api.github.com/rate_limit` with the configured token.

**Rationale**: This endpoint is the oneGitHub REST call documented to succeed for *any*
authenticated token — PAT, fine-grained PAT, or GitHub App installation token — and require zero
scopes/permissions beyond "is this a valid credential." That is precisely FR-003's requirement
("proves authentication and nothing about authorization"), mirroring
`AwsIntegrationAdapter`'s use of `GetCallerIdentity` (046) for the identical reason. `GET /user`
was considered and rejected because it only works for user-associated tokens, not GitHub App
installation tokens — it would silently make installation-token connections unverifiable.

**Alternatives considered**:
- `GET /user` — rejected per above (installation tokens excluded).
- Reading the mapped repository directly during `verify()` — rejected: this would make `verify()`
  succeed or fail based on one specific repo's access, exactly the authentication/authorization
  conflation FR-003 forbids, and `verify()` runs before any entity mapping may even exist yet.

## Decision 3 — Deployments-preferred, workflow-runs-fallback

**Decision**: `GitHubChangeSource.getChanges()` first calls
`GET /repos/{owner}/{repo}/deployments` (most-recent-first, filtered client-side to the requested
window by `created_at`), and returns the first result whose window overlaps if any exist. If none
do, it calls `GET /repos/{owner}/{repo}/actions/runs?created={window-start}..{window-end}`
(GitHub's Actions API supports a native `created` range filter, unlike the Deployments API) and
returns the most relevant run. The returned envelope's `raw` payload includes a discriminator field
(e.g. `answeredBy: 'deployment' | 'workflow-run'`) alongside GitHub's own JSON — additive, not a
normalization, so FR-009's "no cross-provider normalization" still holds for the *provider* data
itself.

**Rationale**: Matches the issue's explicit design constraint and spec FR-007/FR-008 — a
deployment is evidence something shipped; a workflow run is only evidence a job finished. The
`created` range filter is why workflow runs are the *fallback* path technically as well as
semantically: the Deployments API has no equivalent native time-range filter, so it is read
unfiltered (recent-first, small page size) and filtered client-side, which is acceptably cheap
since deployments are comparatively rare per repository.

**Alternatives considered**:
- Always querying both and merging — rejected: adds a second GitHub API call (and its own rate-limit
  exposure) to every read for no benefit, since deployments are strictly preferred when present.

## Decision 4 — Where the entity→repo lookup happens relative to #285's port

**Decision**: The caller resolving a `ChangeSourceQuery` for an entity (the mechanism #285 builds
into `watcher.types.ts`) is responsible for reading the GitHub connection's `entityRepoMap` config
value and, if the entity has an entry, constructing a `ChangeSourceQuery { provider: 'github',
query: { owner, repo } }`. `GitHubChangeSource` itself is mapping-agnostic — it only ever receives
an already-resolved `{ owner, repo }`, never an entity id.

**Rationale**: This keeps `ChangeSourceRead` provider-agnostic (#285 User Story 3's whole point) —
a GitHub-specific "how do I turn an entity into a repo" question does not belong in the adapter's
own read method, which should look identical in shape to a future LaunchDarkly implementation
(entity+window in, raw payload out). The entity-to-owner/repo resolution is naturally adjacent to
where #285 already resolves *which* `ChangeSourceQuery` applies to a given entity.

**Alternatives considered**:
- `GitHubChangeSource.getChanges(entity, window, ctx)` internally re-reading its own connection
  config to resolve the mapping — rejected: this would special-case one implementation of the port
  to also do lookup resolution, duplicating logic the seam story's caller already performs for
  every source, and coupling the adapter to the specific shape of "entity" rather than accepting
  the already-resolved coordinates it actually needs.

## Decision 5 — Rate limits and outages surface as `degraded`, never `answered` with an empty result

**Decision**: A non-2xx GitHub response (429 rate-limited, 5xx, or a network/transport failure) is
caught and returned as `{ partial: true, error }` in the `RawResult` envelope — reusing #285's
existing `degraded` outcome — rather than being interpreted as "zero deployments found."

**Rationale**: This is the same "no false positives, but make unavailability legible" posture
#285 established, applied to GitHub's specific failure modes (FR-011). Since a workflow-run
API call could itself independently fail even after a successful deployments call, both calls are
wrapped the same way and the first failure short-circuits to `degraded`.

## Decision 6 — No SDK dependency

**Decision**: GitHub's REST API is called via the injected `fetch` pattern already used by every
other `fetch`-based adapter in this library (`CoralogixIntegrationAdapter`, `DatadogIntegrationAdapter`),
not the official `@octokit/rest` SDK.

**Rationale**: Two GET endpoints with simple bearer-token auth do not justify a new dependency —
Principle I requires recording what was evaluated and why it was rejected, and the existing
in-repo convention (ten adapters, one dependency-free HTTP pattern) is itself the strongest
evidence for consistency.

## Summary of what does NOT change

- No new database table, column, or migration.
- No new npm dependency.
- `ChangeDetectedPayload` / `TRIGGER_EVENT_TYPES.CHANGE_DETECTED` — untouched.
- `ChangeSourceRead`'s interface (#285) — untouched; GitHub is a second implementation, proving
  the port's provider-agnostic design holds for a real second provider, not just the CloudWatch
  seam case.
