# Research: One-Command AWS Onboarding from the landfall CLI

**Feature**: 081-cli-connect-aws | **Date**: 2026-08-10

## R1 — Org resolution: the session already answers it (spec FR-006 simplified)

**Finding (read from `landfall-cli` source, not assumed)**: a Landfall CLI session is pinned to
exactly ONE organization (feature 043) and the auth cache stores its slug
(`src/auth.mjs` `getCachedSessionSlug`, `cache.org_slug`). The spec's "several orgs → `--org` or
prompt" flow modeled the web sign-in, not this CLI.

**Decision**: the command uses the session's own slug. `--org <slug>` is accepted only as a
GUARD: if it differs from the session's pin, the command stops with "this session is signed in
to <pinned>; run `landfall login` against <requested> first" — it never re-targets a session.
FR-006's acceptance intent (no wrong-org surprise, org echoed before creation) is preserved with
LESS machinery. Recorded as a spec refinement; spec.md FR-006 is amended in the same commit.

## R2 — Platform principal derivation (monorepo endpoint)

**Decision**: `IntegrationsService` gains a small `awsOnboardingInfo()` backed by
`STSClient.GetCallerIdentity` on core-api's OWN default credential chain (no explicit
credentials — the instance role on AWS deployments). The returned `Arn` is
`arn:aws:sts::<acct>:assumed-role/<roleName>/<session>`; the trust-policy principal is derived as
`arn:aws:iam::<acct>:role/<roleName>`. A non-assumed-role identity (an IAM user in some future
deployment) is returned as-is. Cached in-process after first success (FR-002/SC-006); a thrown
credential error (local dev, no chain) → `{ available: false, reason }` with HTTP 200 — an
honest capability answer, not a 5xx, and structurally distinct from the 403 a non-admin gets
(FR-003).

**Why not config**: an env var (`PLATFORM_PRINCIPAL_ARN`) would work but adds a deployment knob
that can silently drift from the actual identity; GetCallerIdentity is the identity. (046
precedent: GetCallerIdentity chosen exactly because success proves authentication with zero IAM
permissions needed.)

**Placement**: `GET /o/:slug/integrations/aws/onboarding-info` on the existing
`IntegrationsController` (already admin-gated — the whole controller carries the admin
`RequirePermission`), reusing `libs/integrations`' existing `@aws-sdk/client-sts` dependency.
Zero migrations, read-only, no secret in the response (FR-001/FR-004).

## R3 — Template pinning + checksum (FR-009)

**Decision**: the CLI hardcodes `{tag: 'v0.1.0', sha256: 'c075540b168619f61416d6a5474d222474b38e5040158c2625fc5afcba784ae7'}`
for `cloudformation/landfall-readonly-role.yaml` (checksum computed against the published tag
during this planning pass). Fetch via `fetch()` from
`raw.githubusercontent.com/landfalls-ai/landfall-aws-onboarding/<tag>/…`, hash with
`node:crypto`, refuse on mismatch BEFORE writing the temp file the customer's `aws` CLI reads.
Updating the pin = a reviewed CLI release (spec assumption, now mechanical fact).

## R4 — Customer-tooling boundary (FR-008)

**Decision**: role creation shells out to the customer's own `aws` binary via
`node:child_process` `spawn` (argv array, `shell: false` — nothing interpolated into a shell
string): `aws cloudformation deploy --template-file <tmp> --stack-name landfall-onboarding
--capabilities CAPABILITY_NAMED_IAM --parameter-overrides …` then
`aws cloudformation describe-stacks … --query … RoleArn … --output text`. Preflight:
`aws --version` (ENOENT → the FR-014 actionable message) and `aws sts get-caller-identity`
(surfaces missing/expired customer credentials BEFORE any mutation, and echoes the ACCOUNT the
role will be created in). Region order (spec edge case): `--region` flag → platform's suggested
region → customer's own AWS CLI default (omit the flag and let their config decide) — whichever
wins is printed. No cloud SDK enters the CLI (SC-003: zero new deps).

## R5 — Registration + health check reuse (FR-010/FR-011)

**Decision**: reuse the existing surfaces verbatim: `POST /o/:slug/integrations/aws/connections`
(`{connectionId, label, config: {authMode:'role', region, roleArn, externalId, …member fields}}`)
and `POST /o/:slug/integrations/aws/health-check` (`{connectionId}`). Name collision: the CLI
FIRST reads `GET /o/:slug/integrations/aws/connections` and refuses on an existing id (FR-011) —
cheaper and clearer than parsing a server error. Default `connectionId`: `aws-<accountId>` (from
the preflight identity) — self-describing and naturally collision-free across accounts;
`--name` overrides.

## R6 — CLI structure (mirror of `src/install`'s command module pattern)

**Decision**: `src/connect/` in `landfall-cli` — `commands.mjs` (flow orchestration, injectable
`fetch`/`spawn`/prompt for `node --test`), `aws.mjs` (template fetch+verify, aws-CLI invocations,
ARN/account-id validation, terraform snippet), wired into `bin/landfall.mjs` dispatch + usage
text. Tests in `test/connect.test.mjs` with the customer-tooling boundary faked (injected spawn),
covering every SC-007 failure mode.

## R7 — What is deliberately NOT built (reaffirmed from spec)

No S3-hosted quick-create; no `landfall onboard` integration (056 unimplemented in CLI); no
Organizations enumeration; no release automation; no change to 079's resolution/credential
semantics. The monorepo PR and the CLI PR are independent (FR-015): the CLI treats a 404 from
the info endpoint as "deployment does not support automated onboarding yet".
