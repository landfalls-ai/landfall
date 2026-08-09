# Contract: GitHub as a `ChangeSourceRead` implementation

Internal TypeScript contract — no new HTTP/wire surface on Landfall's own API. The only externally
visible change is that `GET /o/:slug/integrations?capability=change` (existing route, #285) can now
also return a `github` descriptor once configured.

## `GitHubIntegrationAdapter` (new — `libs/integrations/src/github-adapter.ts`)

```ts
export class GitHubIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'github';
  readonly name = 'GitHub';
  readonly capabilities = ['change'] as const;
  readonly configSchema = {
    fields: [
      { key: 'token', label: 'Access token', type: 'secret', required: true,
        help: 'A fine-grained personal access token or GitHub App installation token' },
      { key: 'entityRepoMap', label: 'Entity → repository mapping (JSON)', type: 'text', required: false,
        help: '{"<entityId>": "<owner>/<repo>", ...} — explicit only, never inferred' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult>;
}
```

**Postconditions**: `verify()` returns `status: 'connected'` only after a real `GET /rate_limit`
call succeeds against GitHub (or an injected `fetch` in tests) with the configured token; any
non-2xx response or transport error returns `status: 'failed'` with GitHub's own message where
available.

## `GitHubChangeSource` (new — `libs/integrations/src/github-change-source.ts`)

```ts
export class GitHubChangeSource implements ChangeSourceRead {
  async getChanges(
    entity: EntityRef,
    window: { startMs: number; endMs: number },
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

Satisfies #285's `ChangeSourceRead` contract (`libs/integrations/src/change-source.ts`) exactly —
no GitHub-specific method added to the interface. The caller is responsible for having already
resolved `{ owner, repo }` from the entity (per research.md Decision 4) and supplying them via
whatever mechanism #285's `ChangeSourceQuery.query` carries for this provider; `GitHubChangeSource`
itself does not read `entityRepoMap`.

**Preconditions**: caller has resolved `owner`/`repo` for `entity`; `ctx.tenantId` identifies the
organization whose `github` connection should be used.

**Postconditions**:
- Deployments in `window` are preferred; if none, workflow runs in `window` are used instead.
- `RawResult.raw` is `{ answeredBy: 'deployment' | 'workflow-run', payload: <GitHub's raw JSON> }`.
- `RawResult.partial === true` on any GitHub-side failure (rate limit, outage, auth failure at
  read time even if `verify()` earlier succeeded) — never interpreted as "no changes."
- No method on this class, nor any function it calls, issues a `POST`/`PATCH`/`PUT`/`DELETE`
  request to GitHub — asserted structurally by a test scanning the file's HTTP verbs.

## Structural guarantee (SC-005)

A test (`libs/integrations/test/github-change-source.spec.ts` or a dedicated structural spec)
asserts that `github-adapter.ts` and `github-change-source.ts` contain no string literal matching
a write HTTP method (`'POST'`, `'PUT'`, `'PATCH'`, `'DELETE'`) passed to `fetch`, making "read-only"
a property of the source tree, not a promise.
