# Implementation Plan: Demo sandbox

**Branch**: `20261002-124029-practice-rooms` | **Date**: 2026-10-02 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20261002-124029-practice-rooms/spec.md`
**Prototype**: [prototype/demo-sandbox-plan.html](./prototype/demo-sandbox-plan.html) (published privately as
`https://claude.ai/artifact/VddesnpLd1J7USEPSKLEUW`)

**Status**: design draft. Research, data model and contracts are summarized here and are not yet split
into their own files. The mandatory senior design review has NOT run. No task list exists yet.

User-facing name: **Demo sandbox**, with a **scenario catalog** and **demo rooms**. Code name: `practice`
(module, tables, routes), chosen so it cannot be confused with the older first-run guided demo
(`apps/core-api/src/demo`, feature 036), which this feature replaces for an organization while it is on.

## Summary

A member opens the Demo sandbox page, picks a scenario from a catalog filtered by level, kind of
incident and alert source, and starts it. The product builds a sandbox that belongs to that one demo on
the hosted LocalStack, writes an hour of history, raises the scenario's alert through the real trigger
pipeline and opens a real incident room that is marked as a demo. A background job advances the
simulation and reads what people changed. Colleagues join the one demo in progress. A guide in the room
carries the briefing, guided steps for easy scenarios, milestones, hints, how to reach the sandbox from
a terminal, and a sandbox console for changing the simulated system by hand. When the system recovers
the room offers a debrief. A demo room pages nobody, sends nothing outside, writes no organization
memory and counts in no statistic.

Two engines already exist and were exercised live: `web-edge-demo` (one bad config value) and
`cascade-demo` (network fault plus retry storm, PR #2311). Both were written to be driven from a
laptop. This feature moves the driving into the product and adds a scenario kit so that further
scenarios are one definition each.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 20 (NestJS services), React 18 (web).
**Primary Dependencies**: existing only. `@landfall/simulation` (engines), `@aws-sdk/client-s3`,
`client-cloudwatch`, `client-cloudwatch-logs` already used by the simulation library; EC2 through the
raw Query API over `fetch` (already in `cascade-demo/infra.ts`), so no new SDK dependency in core-api.
**Storage**: Postgres. Two new tenant tables with row-level security, one new column on the integration
connection, one on incidents. Next free migration number: 0069.
**Testing**: Jest unit tests for the scenario kit and each scenario's truth table, Testcontainers
integration for the lifecycle and for containment, Playwright for the catalog and the guide.
**Target Platform**: the existing four-process image. The tick job runs in `background-worker`.
**Project Type**: web application in the monorepo.
**Performance Goals**: a room open within 60 seconds of Start (SC in spec); a tick every 20 seconds.
**Constraints**: the hosted sandbox is one LocalStack community container capped at 400 MB with 400 MB
swap on a t4g.small. Measured: about 95 MB once for the EC2 provider, about 5 MB per additional
account. Global cap of three demos at once by default. Caddy limits the sandbox to 60 requests per 10
seconds per IP, so the engine must not go through the public URL.
**Scale/Scope**: fourteen catalog entries, seven playable in the first release.

## Design decisions

### D1. One sandbox per demo, by LocalStack account

LocalStack namespaces state by account, and a 12-digit `AWS_ACCESS_KEY_ID` is the account id. Verified
on the hosted sandbox on 2026-10-02: metrics, log groups and EC2 resources written under one account id
are invisible under another. S3 bucket names are global and unauthenticated on community LocalStack, so
each demo also gets a unique bucket name with an unguessable suffix. A run therefore owns: a random
12-digit account id, a bucket `demo-<run suffix>-config`, and nothing else.

Cleanup deletes the run's bucket (all versions), its log groups, alarms and EC2 resources. Community
LocalStack has no per-account reset (`/_localstack/state/reset` returned 404), so cleanup is explicit
per resource type and each scenario declares what it created.

### D2. The engine talks to the sandbox from inside the network

New config `PRACTICE_ENGINE_ENDPOINT_URL` (in AWS: `http://localstack:4566`). The room's data source and
the people use the public URL (`DEMO_AWS_ENDPOINT_URL`, `https://sandbox-dev.landfalls.ai`). This keeps
the tick job off the public rate limit and off the public internet. Integration config validation keeps
refusing non-https endpoints for customer connections; the engine endpoint is deployment config, not a
tenant integration.

### D3. A data source that exists for one room only

Problem found in the code: a second AWS connection in an organization is offered in every room, and an
unnamed read becomes `ambiguous` when two connections exist (`resolveConnection`). A demo's source must
not leak into real incidents and a demo room must not see real sources.

Decision: an **incident-scoped connection**. The integration connection row gains a nullable
`scope_incident_id`. `TenantCredentialResolver.configuredConnections` and `resolve` take an optional
incident scope: a room that has scoped connections sees only those; every other caller sees only
unscoped ones. Scoped connections are hidden from integration settings, the marketplace and org-wide
features. The incident id is threaded through the paths that resolve a source: Beacon's investigation,
`SignalsService.incidentCatalog` and `scopeFor`, widget build and render, chat reaction, verification.

Rejected: a separate organization per demo (members could not join with their own identity, and the
point is to practice with colleagues inside their own organization); attachments as the scope (they
bind external agents only, Beacon treats them as advisory); naming the connection in every read (the
ambiguity would still hit every real room in the organization while a demo runs).

This is the riskiest change in the feature because it touches the credential wall. It gets its own
phase, its own tests, and the senior review must check every resolver call site.

### D4. Marking and containment

A demo room is marked two ways: a server-only timeline event `practice.marked` appended at creation,
and a column `practice_run_id` on the incident for list badges and filtering. Today any member can post
`demo.marked` through the events route; both types are added to the server-only list (spec FR-029).

Containment gates, each with a test:

| Surface | Today | Change |
|---|---|---|
| Organization memory extraction and proposal decisions | runs on every resolved incident | skip demo rooms |
| Similar incidents (`multi-source.service.ts similar()`) | all tenant incidents | exclude demo rooms, both directions |
| Resolved email | sent on resolve | not sent |
| Stakeholder updates (comms approve) | real egress | forced simulated in a demo room |
| Channel mirror, Buzz reactor | mirrors room events | skip |
| Paging / on-call | per trigger | none: the alert is raised with paging suppressed |
| Analytics and org metrics (`libs/org-metrics/src/exclusion.ts`) | `is_demo` exists for 036 | extend to practice |
| Incident list | no badge | returns `practice` flag, shown as a Demo pill, hidden by default filter |

### D5. Lifecycle in the product

Tables (migration 0069, RLS copied from `0062_maintenance_windows`, plus a SECURITY DEFINER lister for
the cross-tenant job):

- `practice_runs`: id, tenant, scenario key, incident id, state (`preparing`, `running`, `solved`,
  `ended`, `failed`), sandbox account id, bucket, engine state (jsonb, versioned), hints opened,
  started by, started at, last activity at, solved at, ended at, end reason.
- `practice_participants`: run id, user id, joined at, completed (bool). Unique per run and user.

Partial unique index on (tenant) where state in (`preparing`, `running`) enforces one demo per
organization. A global count check at start enforces the deployment cap.

Job `practice-tick`, cron `*/20 * * * * *`, owned by `sweeps`, under the registry's per-job lock: for
each running demo, load engine state, call the scenario's `tick`, persist, fold milestones from the
incident's timeline, end on idle (30 minutes) or age (2 hours). Start is a two-step: the route inserts
the run as `preparing` and returns; the job (or an immediate async kick in the same process) prepares
the sandbox, opens the room through `TriggersService.ingest` with the scenario's alert payload run
through the real provider normalizer, starts Beacon, and flips to `running`. A run stuck in `preparing`
for two minutes is failed and cleaned up. Engine state lives in the row, so a restart loses nothing.

Routes under `o/:slug/practice`: `GET catalog`, `GET current`, `POST runs` (start), `POST
runs/:id/join`, `POST runs/:id/hints/next`, `GET runs/:id/guide`, `GET|POST runs/:id/console/...`,
`POST runs/:id/end`, `GET runs/:id/debrief`. All behind the existing guards; console routes require a
human session (no API-key or agent principal). Not in code as of 2026-10-19: the console routes (`runs/:id/console/...`) do not exist, and `apps/core-api/src/practice/` has no console controller.

Enablement: env `PRACTICE_ENABLED` = `off` | `all` | comma-separated organization slugs, default `off`;
`PRACTICE_MAX_CONCURRENT` default 3 (correction 2026-10-19: the schema default is 1, in `libs/config/src/config.schema.ts`). The web learns it from `GET catalog` (404 when off).

### D6. Scenario kit

`libs/simulation/src/practice/`: a `PracticeScenario` interface (card, briefing, guided steps, hints,
milestones, console controls, alert payload and source, prepare, tick, snapshot, debrief, cleanup), an
IO seam (`PracticeIo`) so a scenario never builds its own clients, and a catalog module that also lists
coming-soon entries (card only). The two existing engines are wrapped first. New first-release
scenarios are written against a small stepped model helper: declared state, declared effects of each
console control, declared metrics and log lines derived from state.

Catalog (first release playable in bold):

| Level | Scenario | Kind | Alert source |
|---|---|---|---|
| Easy | **One bad value** (web-edge engine) | Deploy and config | CloudWatch alarm |
| Easy | **The queue that stopped moving** | Queue | Datadog monitor |
| Easy | **Who turned that on?** | Feature flag | Sentry issue |
| Easy | Expired overnight | Expiry | PagerDuty page |
| Medium | **Slow, not down** | Dependency | PagerDuty page |
| Medium | **After the cache flush** | Capacity | Alertmanager |
| Medium | The pool that ran dry | Deploy and config | Sentry issue |
| Medium | The record that pointed nowhere | DNS | Grafana alert |
| Medium | Noisy neighbour | Capacity | Datadog monitor |
| Hard | **Everything is red at once** (cascade engine) | Network | CloudWatch alarm |
| Hard | **The loudest alarm is lying** | Misleading signals | Coralogix alert |
| Hard | Quiet exfiltration | Security | Security finding (Cortex XDR) |
| Hard | Two primaries | Data | Opsgenie alert |
| Hard | It was the deploy tool | Source control | GitHub deployment |

Every telemetry read in a demo still comes from the one sandbox (CloudWatch metrics and logs). The
"alert source" is the provider whose payload shape opens the room, sent through that provider's real
normalizer, so a member sees a Datadog-shaped or Sentry-shaped alert without a Datadog account.

### D7. The sandbox console (accepted exception to Principle V)

Operator decision 2026-10-02: the console is in. It is a page titled as the simulated company's cloud
console, not as Landfall, with per-scenario controls: a versioned config file editor and, for network
scenarios, default-route selects per route table. It writes only to the demo's own sandbox account and
bucket, through routes that require a human session, and each change is appended to the room's
timeline as applied by that person. No MCP tool, no agent path, and it never indicates which change is
the fix. Recorded in Complexity Tracking and to be noted in the constitution as a PATCH (precedent:
v2.2.1).

Not in code as of 2026-10-19: no sandbox console route or page exists yet, and `apps/core-api/src/practice/` has no console controller.

### D8. Web

**Revised 2026-10-02 by the operator**: no side-menu entry. The entry is a Demo button on the Incidents
page; the catalog opens from it with a general explanation on top; after Start the page shows the links
an investigator needs (room, agent join link, sandbox access). The paragraph below is kept as first
written; where it says `AppRail` entry or Home invitation, read "Incidents page".

`apps/web` only in the first release (Edge parity deferred; a demo room already opens in Edge like any
room). New route and `AppRail` entry "Demo sandbox"; pages `DemoSandboxPage` (catalog, filters,
in-progress banner), `ScenarioPage`; in the room, a "Demo guide" button opening a side panel with four
tabs (Guide, Hints, Sandbox, Team); `SandboxConsolePage`; `DebriefPage`. Home shows the invitation
through the existing `overviewExtra` seam for members with no completed scenario. While on for an
organization, the 036 `GuidedDemoPrompt`, `DemoWizard` and the invite gate are not shown.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | LocalStack is the sandbox; no new infra. The scenario kit is product core (the simulation harness, PRODUCT_PLAN §13). |
| II. Security & tenant isolation | PASS with review | RLS on both new tables; scoped connections narrow, never widen, what a room can read (D3); console routes human-only (D7). The sandbox itself is public with test keys by design; isolation between demos is by unguessable account id and bucket, which protects against accident, not a determined guesser. Recorded as a limitation; nothing in a sandbox is real. |
| III. Stateless & N-up safe | PASS | Engine state in `practice_runs`; job owned by `sweeps` under the registry lock (D5). |
| IV. Event-sourced truth & provenance | PASS | `practice.marked`, console changes, hints and end are timeline events; `practice_runs` is operational state, the room's history stays in the timeline. |
| V. Suggest only, one approval | DEVIATION, accepted | The console lets a person change a simulated system from inside the product (D7). Operator-approved 2026-10-02. Bounded: demo sandbox only, human only, never an agent, audited. |
| VI. Monorepo & NestJS | PASS | `libs/simulation`, `apps/core-api/src/practice`, `apps/web`. |
| VII. Spec-driven, test-backed | PLANNED | Truth-table unit tests per scenario (the cascade engine has 47), lifecycle and containment integration tests, Playwright for catalog and guide. |

**Integration Definition of Done**: not applicable. No new external integration; the demo source is the
existing AWS source pointed at the sandbox.

**Post-design re-check (after Phase 1)**: not yet run.

**Mandatory senior design review**: not yet run. It must check, against live source: every call site
of `TenantCredentialResolver` and `resolveConnection` (D3); each containment surface in D4; that
`TriggersService.ingest` can suppress paging and attach a run; the server-only event list; the job
registry's 6-field cron support.

## Phases

1. **Scenario kit and two wrapped engines** (library only, no product change): types, IO, catalog,
   `one-bad-value`, `everything-is-red`, unit tests, a CLI to run a scenario locally against a
   LocalStack container. Not in code as of 2026-10-19: no practice CLI exists (`libs/simulation/src/practice/` is the library, and no command or project target runs it).
2. **Scoped connections** (D3) with resolver tests. Ships dark; nothing creates a scoped connection yet.
3. **Lifecycle** (D5): migration, module, job, start, join, end, cleanup, enablement, containment (D4).
4. **Web**: catalog, scenario page, guide panel, debrief, Home invitation, rail entry.
5. **Console** (D7) and the constitution note.
6. **Five more scenarios** on the kit, docs page, deployed walkthrough on the `landfall` organization
   only (`PRACTICE_ENABLED=landfall`).

Each phase is a separate PR. Phases 1 and 2 are safe to merge independently. Nothing is deployed on
Sunday 2026-10-04 (live session with a guest).

## Project Structure

```text
specs/20261002-124029-practice-rooms/
├── spec.md
├── plan.md
├── prototype/demo-sandbox-plan.html
└── checklists/requirements.md

libs/simulation/src/practice/
├── types.ts            # PracticeScenario, cards, guide, console controls (exists, to extend)
├── io.ts               # PracticeIo over a sandbox account (exists)
├── catalog.ts          # every card, playable or coming soon
├── kit/                # stepped model helper for declarative scenarios
└── scenarios/          # one file per scenario (cascade.ts exists, untested)

apps/core-api/src/practice/
├── practice.module.ts  # registered in app.module.ts and worker/worker-app.module.ts
├── practice.controller.ts, practice-console.controller.ts
├── practice-runs.service.ts, practice-engine.service.ts, practice-tick.job.ts
└── practice-containment.ts   # the one predicate every gate in D4 calls

libs/persistence/prisma/migrations/0069_practice_runs/
apps/web/src/pages/practice/    # DemoSandboxPage, ScenarioPage, SandboxConsolePage, DebriefPage
apps/web/src/features/practice/ # GuidePanel and api client
apps/docs/                      # "Demo sandbox" page
```

**Structure Decision**: the engine stays in `libs/simulation` (already imported by core-api); product
lifecycle is one NestJS module; UI is in `apps/web` and not `libs/org-ui` until Edge parity is wanted.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Principle V: a person changes a simulated system from inside Landfall (sandbox console) | A member with no terminal or AWS CLI could not fix a scenario, and the first experience must not depend on local tooling. Operator decision 2026-10-02. | Terminal-only fixes exclude most first-time users. A "mark as fixed" button would teach nothing and the system would not react truthfully. |
| Incident-scoped connections touch the credential resolver | A demo's source must exist in one room only (D3) | A second org-wide connection leaks into real rooms and makes their unnamed reads ambiguous. |
