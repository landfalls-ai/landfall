# Quickstart: GitHub deployments + workflow runs as a change source

## Verify locally

```bash
pnpm nx test integrations
```

Covers: `verify()` success/failure against an injected `fetch`, capability listing inclusion,
deployment-preferred vs. workflow-run-fallback behavior, unmapped-entity not-connected outcome,
rate-limit → degraded outcome, and the structural no-write-verb check.

## Manually exercise against real GitHub (optional, not required for CI)

1. Create a fine-grained PAT with read-only access to one test repository (no scopes beyond
   `contents: read`, `deployments: read`, `actions: read`).
2. Configure a `github` connection for a test organization with that token.
3. Confirm `verify()` reports connected.
4. Set `entityRepoMap` to `{"<some-entity-id>": "<owner>/<repo>"}` for a repo with at least one
   recent deployment or workflow run.
5. Run a change-correlation read for that entity over a window containing the deployment/run and
   confirm the response names the correct environment/timestamp and `answeredBy`.

## Prove the structural guarantees

```bash
grep -n "'POST'\|'PUT'\|'PATCH'\|'DELETE'" libs/integrations/src/github-adapter.ts libs/integrations/src/github-change-source.ts
```
Expected: no output (or only in comments explaining why not).

## Prove FR-005/FR-006 (no inference)

In a test, construct an entity with no entry in `entityRepoMap` and confirm the resolution reports
`not-connected` — never a read against any repository, mapped or otherwise.
