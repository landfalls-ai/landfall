# Verification record: Pluggable Core

**Status (2026-09-07)**: all four phases are implemented on stacked **draft** pull requests.
Nothing has been merged to `dev` yet, so there is no deployed walkthrough; this file records the
local verification per phase and what the operator still owes. The deployed section is to be
filled in after each phase's `dev` push (the CI integration run link, the selector defaults seen
in the deployed `.env`, and `GET /health/jobs` from the API and worker processes).

## Pull requests (stacked, drafts on purpose: `dev` is production)

| Phase | PR | Base | Commit |
|---|---|---|---|
| 0 | #2188 | `dev` | `fb101602` |
| 1 | #2189 | `pluggable-core/phase-0` | `13f2e742` |
| 2 | #2191 | `pluggable-core/phase-1` | `75d76cc3` |
| 3 | (opened with this commit) | `pluggable-core/phase-2` | see `git log pluggable-core/phase-3` |

## Local verification, per phase

| Phase | Unit | Libs | Integration (Docker, in band) |
|---|---|---|---|
| 0 | core-api 193 suites / 1,944 | events, config, testing, org-memory, diagnosis-agent green | vault (OpenBao) 11/11, smtp (MailHog) 8/8 |
| 1 | core-api 198 / 1,975 | kv 21, events 39, observability 33, dashboard-engine 64, sandbox-worker 12, diagnosis-agent 92 | redis-kv 19, nats-event-bus 17, widget-executor-parity 6, throttler multi-instance (44 total) |
| 2 | core-api 206 / 2,074 | contracts 160, integrations 168, org-memory 97, comms 37, oncall 161, triggers 76, signals 81 | postgres-memory 23/23, signals-catalog 3/3; zep skipped without `ZEP_API_KEY` |
| 3 | core-api 209 / 2,101 | widget-catalog 45, warroom-ui 414, auth 89, observability 53, remediation 15, dashboard-engine 64, sandbox-worker 12 | openfga-authorizer 11, audit-sink 9 (20 total) |

Every phase: `selectors-default.spec.ts` proves each selector's default resolves to the
pre-feature implementation and that invalid or half-configured values fail startup naming the
variable; `ports-injected-by-token.spec.ts` proves no consumer bypasses a token.

## Behaviour changes to know about (all recorded in the PR bodies)

- Phase 1: the telemetry registry's context hint now reaches the investigator's opening prompt on
  live runs (a latent bug surfaced by typing the agent ports); on a Redis outage the hourly voice
  retention sweep and the SLO tick are skipped rather than run without coordination.
- Phase 2: Teams and Telegram channels that were configured but could not send now deliver
  approved messages; Grafana can open incidents (shared-header auth over the org ingest token
  until a dedicated secret column exists).
- Phase 3: the retired 410 remediation handler was renamed from `execute` (route unchanged) so the
  no-execute source scan holds.

## Owed by the operator

- Merge decisions for the four drafts, in order.
- Four screenshots for the MCP-server docs page (listed in the page's alt texts).
- Targeted Terraform apply for the Caddy `handle /triggers/*` entry.
- A `ZEP_API_KEY` to run the live Zep conformance suite once.
- After each `dev` push: fill in the deployed section below.

## Deployed (to be filled in after each phase's `dev` push)

| Phase | Integration run | Selector defaults observed | `GET /health/jobs` (API / worker) |
|---|---|---|---|
| 0 | | | |
| 1 | | | |
| 2 | | | |
| 3 | | | |
