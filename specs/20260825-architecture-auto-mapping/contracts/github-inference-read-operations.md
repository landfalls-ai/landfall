# Contract: GitHub-side inference using existing read operations (no new operations needed)

Governs FR-001, FR-004's v1 external-dependency scope (b) (Clarifications 2026-09-10). Unlike
the AWS side (`aws-inventory-read-operations.md`), this contract adds **nothing** to
`libs/signals/src/plugins/github/github.plugin.ts` — research R2 confirmed the existing
operation set is sufficient.

> **Revision 2026-09-10 (senior design review M5, research R17)**: GitHub is not in
> `SINGLE_CONNECTION_PROVIDERS` either, so an org can in principle have more than one GitHub
> installation connected. Every operation below is invoked with an explicit `connectionId` on
> `TenantContext` (enumerated via `TenantPluginRegistry.listFor(tenantId)`, filtered to `source
> === 'github'`) — never a bare, connection-less invoke — and every derived `subjectKey`
> (`architecture-map-write-port.md`) carries that `connectionId`, so two installations'
> identically-named repositories don't collide.

## Operations used (all pre-existing)

| operation | Used for |
|---|---|
| `listInstallationRepositories` | Enumerate the org's repositories — the starting point, same as `GithubRepoMappingService` (research R3) |
| `searchCode` | Find dependency manifests (`package.json`, `requirements.txt`, `go.mod`, `pom.xml`, `Gemfile`, …) and recognizable SDK import statements (`import boto3`, `require('stripe')`, `from twilio import`, …) per repository |
| `getFileContents` | Read a matched manifest/import file to extract the actual dependency names/versions |

## v1 inference rules (deliberately simple — an honest heuristic, not a claim of sophistication, mirroring `GithubRepoMappingService`'s own documented restraint)

1. **Dependency manifest parsing**: for a recognized manifest file, each declared dependency
   name is checked against a small, explicit allow-list of vendor-identifying package names
   (e.g. `aws-sdk`/`@aws-sdk/*`, `stripe`, `twilio`, `@sendgrid/*`, `datadog`) — never an
   attempt to resolve arbitrary package names to "is this a vendor," which would have an
   unbounded false-positive rate incompatible with SC-002's 90% precision bar.
2. **SDK import matching**: a `searchCode` hit for a known SDK's characteristic import
   statement counts as a **weaker** signal than a manifest entry (an import can be dead code;
   a manifest entry is at least a declared intent) — scored below the manifest-entry match, per
   research R9's match-score scale, mirroring the manifest-vs-import distinction the spec's own
   Edge Cases draw ("Observed-from-code and observed-from-running are different strengths of
   evidence").
3. **Env-var-reference matching**: a `searchCode` hit for a vendor-identifying environment
   variable name (e.g. `STRIPE_SECRET_KEY`, `DATADOG_API_KEY`) is evidence of the same strength
   class as an SDK import — a reference, not a running dependency.
4. **A monorepo is not one service** (spec Edge Case): manifest/import matches are attributed to
   the nearest enclosing directory that itself looks like a service root (contains its own
   manifest file), never to the repository as a whole when multiple such roots exist in one
   repo — avoiding the spec's named failure mode of flattening a monorepo into one element.

## What this deliberately does not attempt in v1

- Resolving a package name to a specific vendor's *live* status (that's the sibling
  `20260825-vendor-status-watch` feature's job, consuming this feature's output).
- Any dependency inferable only from live network traffic or distributed tracing (Clarifications
  2026-09-10 — explicitly out of scope for v1).
- Full static analysis / call-graph tracing — `searchCode` is a text search, not a compiler; a
  match is evidence, never a proof, and is always scored and attributed accordingly (never
  written above the 'unconfirmed' confidence state, FR-009).

## Independent Test

Point a mapping pass at a GitHub installation with one repository containing a `package.json`
declaring `stripe` and a second repository containing no vendor-identifying manifest entries
but one `searchCode` hit for `DATADOG_API_KEY` in a config file. Confirm the first produces an
`unconfirmed` external-dependency element for Stripe at a higher `matchScore` than the second's
Datadog element, and that both carry an `Observation` naming the exact file/line evidence
(FR-005). This fixture — like the AWS side's (`aws-inventory-read-operations.md`) — is one input
to SC-002's precision **target**, not proof of it in isolation (research R9's correction, S4).
