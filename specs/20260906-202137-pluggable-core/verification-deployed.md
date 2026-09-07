# Verification record: Pluggable Core

**Status (2026-09-07)**: all four phases are merged to `dev` and deployed. The Caddy route for
the generic trigger endpoint is live via a targeted Terraform apply. Two items remain, both
requiring the operator (see below).

## Pull requests (stacked; merged in order)

| Phase | PR | Base | Squash-merge commit | CI (`verify`) | Deploy |
|---|---|---|---|---|---|
| 0 | [#2188](https://github.com/landfalls-ai/landfall/pull/2188) | `dev` | `71a894a4` | pass (only the pre-existing `apps/edge` submodule-pin baseline: 14 failed / 6 skipped / 745 passed / 765 total) | success |
| 1 | [#2189](https://github.com/landfalls-ai/landfall/pull/2189) | `dev` (retargeted, rebased) | `9a0603bb` | pass (same baseline only) | success |
| 2 | [#2191](https://github.com/landfalls-ai/landfall/pull/2191) | `dev` (retargeted, rebased) | `761f555e` | **first run failed** (see below); amended, second run pass (same baseline only) | success |
| 3 | [#2192](https://github.com/landfalls-ai/landfall/pull/2192) | `dev` (retargeted, rebased) | `149735cc` | pass (same baseline only) | success |

**The `apps/edge` submodule-pin failure is pre-existing and unrelated**: confirmed identical on
`dev`'s own push at `a67dcc7b` (this feature's base commit) before any Pluggable Core code
existed. A test fixture pins `external/landfall-cli` to one commit; CI's checkout resolves the
submodule to a different one. Not touched by this feature; left as a separate, standing issue.

**Merging required rebasing each phase onto the real `dev`** (not just retargeting the PR base):
squash-merging Phase 0 produced a new commit with no shared ancestry with `pluggable-core/phase-1`'s
original history, so each subsequent phase's single commit was extracted with `git rebase --onto
origin/dev <old-previous-phase-tip> <phase-branch>` and force-pushed. Since each squash commit's
tree is byte-identical to the phase branch's original tip, every rebase applied cleanly except
one real conflict (below).

## A real regression, caught by CI and fixed before merging

Phase 2's first CI run failed with **12 new test-suite failures** beyond the known baseline:
`libs/dashboard-engine` (10 spec files) and `apps/sandbox-worker` (2 spec files) failed to even
load, with `SyntaxError: Cannot use import statement outside a module` from `@noble/curves` via
`nostr-tools`. Phase 2's telemetry-factory work (`libs/signals/src/plugins/buzz/factory.ts`) pulls
`buzz-bridge` → `nostr-tools` into both projects' test dependency graph for the first time; the
`transformIgnorePatterns`/`.js`-transform fix for that ESM package had been added later, only to
Phase 3's commit, and had been masking the regression in every local full-suite run taken after
Phase 3 landed on top locally. Fixed by backporting the exact fix into Phase 2's own commit
(`libs/dashboard-engine/jest.config.ts`, `apps/sandbox-worker/jest.config.ts`), re-verified locally
(12/12 and 64/64 passing), and re-run through CI before merging. Phase 3's rebase onto the fixed
Phase 2 hit one trivial comment-wording conflict on the same two files (content otherwise
identical) — resolved in favor of the merged wording.

## Local verification, per phase (unchanged from the pre-merge record)

| Phase | Unit | Libs | Integration (Docker, in band) |
|---|---|---|---|
| 0 | core-api 193 suites / 1,944 | events, config, testing, org-memory, diagnosis-agent green | vault (OpenBao) 11/11, smtp (MailHog) 8/8 |
| 1 | core-api 198 / 1,975 | kv 21, events 39, observability 33, dashboard-engine 64, sandbox-worker 12, diagnosis-agent 92 | redis-kv 19, nats-event-bus 17, widget-executor-parity 6, throttler multi-instance (44 total) |
| 2 | core-api 206 / 2,074 | contracts 160, integrations 168, org-memory 97, comms 37, oncall 161, triggers 76, signals 81 | postgres-memory 23/23, signals-catalog 3/3; zep skipped without `ZEP_API_KEY` |
| 3 | core-api 209 / 2,101 | widget-catalog 45, warroom-ui 414, auth 89, observability 53, remediation 15, dashboard-engine 64, sandbox-worker 12 | openfga-authorizer 11, audit-sink 9 (20 total) |

Every phase: `selectors-default.spec.ts` proves each selector's default resolves to the
pre-feature implementation and that invalid or half-configured values fail startup naming the
variable; `ports-injected-by-token.spec.ts` proves no consumer bypasses a token.

## Deployed (`api.landfalls.ai`, checked 2026-09-07 after all four deploys)

| Check | Result |
|---|---|
| `GET /health/ready` | `{"status":"ok","info":{"app":"up","postgres":"up","redis":"up","nats":"up"}}` |
| `GET /health/jobs` (core-api, `BACKGROUND_ROLES=none`) | all 10 scheduled jobs report `"ownedHere":false,"lastResult":"deferred"` — the registry correctly defers every sweep to the worker process, proving the ownership/discovery mechanism works under the real deployment topology |
| `GET /health/jobs` (worker) | not checked — the worker process has no public route through Caddy; internal-only by design |
| `POST /triggers/grafana/<slug>` | `401` (reaches the generic trigger route's auth guard, not a 404 — confirms the Caddy `handle /triggers/*` route and the registry-backed controller are both live) |
| `app.landfalls.ai` | `200` |

Selector defaults were not read directly off the deployed `.env` (no shell access to the box by
design — no SSH); the behavioural checks above are the equivalent evidence that every port
resolved to its default implementation (no `MODEL_PROVIDER`, `ORG_MEMORY_BACKEND`, `AUTHORIZER`,
etc. were set in the SSM parameter set this feature added, and the app is healthy).

## The Caddy route: applied

`terraform apply -target='module.app_instance.null_resource.redeploy_compose'` was run from a
clean checkout of `origin/dev` (a rebased/feature-branch checkout computes a different
`app_source_revision` than what CI actually deployed, which pulls `null_resource.build_push_app`
into the plan — confirmed by re-running the plan from the correct checkout, which came back
touching only the Caddyfile SSM parameter and the redeploy provisioner). The plan showed no
`docker-compose.yml` content change and no image rebuild, so the provisioner's `docker compose up
-d --remove-orphans` recreated nothing; the Caddyfile diff triggered the script's existing
restart-on-change fallback, a single `docker compose restart caddy`. This is a materially
different shape from the 2026-09-05 incident (five Node services recreated simultaneously while
decompressing two ~1 GB images under low memory); confirmed against the plan diff and the actual
apply log (35 seconds, one `local-exec` provisioner, SSM command status `Success`) before running
it, and the operator confirmed proceeding. Verified live afterward (table above): the box did not
wedge, `/health/ready` is green, and the new route responds.

## Owed by the operator

- Four screenshots for the MCP-server docs page (listed in the page's alt texts) — cannot be
  taken without a real admin session connecting a real (or the fixture) MCP server through the
  UI.
- A `ZEP_API_KEY` to run the live Zep conformance suite once (`zep-memory-conformance.integration-spec.ts`
  is `describe.skip` without it) — requires a Zep Cloud account, which only the operator can create.
