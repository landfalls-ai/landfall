# Implementation Plan: Self-Hosted Loki Log Aggregation

**Branch**: `20260821-160438-loki` | **Date**: 2026-08-21 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260821-160438-loki/spec.md`

> **Reviewed and corrected 2026-08-21** under the constitution v1.3.0 mandatory senior design
> review. Every reuse/mechanism claim below was checked against the live source. This plan's
> central claim — **zero new trigger-pipeline code on Landfall's side** — was checked file by file
> and **holds**: the Alertmanager guard, controller, normalizer, dedup query, and Alertmanager's
> own catch-all route contain no Prometheus-specific assumption (research.md R6's verification
> table). Eight other claims were wrong and are corrected in place; see research.md's revision
> note and R9–R14. The corrections that change *work*, not just wording:
> - `deploy/aws/envs/dev/main.tf` **does** need a change — two entries in `module.logging.services`,
>   without which `awslogs-create-group: "false"` means the two new containers never start (R9).
> - `user_data.sh.tftpl` sits inside `user_data_replace_on_change = true`, so this feature forces
>   a **dev instance replacement**; the quickstart's original "confirm the plan does not touch
>   `aws_instance.app`" check was self-contradictory and is rewritten (R8/R9).
> - Loki's ruler needs `enable_alertmanager_v2: true` (Alertmanager dropped the v1 API in v0.27.0;
>   this stack pins v0.28.1) and its rule file must live under `/etc/loki/rules/fake/`, or US3
>   delivers nothing, silently (R10).
> - Loki's `auth_enabled`/`X-Scope-OrgID` was never considered: the config must set it explicitly,
>   the plugin and wizard schema need an optional `tenantId`, and `verify()` must call
>   `/loki/api/v1/labels` rather than `/ready`, which cannot detect the failure FR-005 exists to
>   prevent (R11).
> - Retention needs `compactor.retention_enabled: true`; `limits_config.retention_period` alone
>   deletes nothing, so FR-003 would have shipped unmet (R4, corrected).
> - Promtail discovers itself and Loki, and every container here ships to a CloudWatch group behind
>   a 34 MB/day alarm that has already been tripped once — three named mitigations, not polish (R12).
> - The Docker-socket mount is not made read-only by `:ro`; Principle II is a bounded, recorded
>   exception, not the "net simplification" originally claimed (R13).
> - `describeLogGroups` receives `logGroupNamePrefix`, not `label`, from the shortcut tool (R5).
>
> **"Deferred, with reason" is no longer empty.** The original "None" did not survive review: three
> genuine items are recorded below, including one spec.md edge case the plan had never answered.

## Summary

core-api's structured logs today reach only CloudWatch (via the `awslogs` Docker logging driver)
— unreachable to the investigator agent the way every other connected source already is. This
feature stands up self-hosted **Loki** (single-binary mode, filesystem storage, 24h retention) and
**Promtail** as two more containers on the existing dev app instance, alongside the
Collector/Prometheus/Alertmanager already there. Promtail ships logs via Docker Engine API service
discovery (`docker_sd_configs`) — proven live (research.md R1-R2) to work against core-api's real
`awslogs`-driven container without any change to its logging driver, thanks to Docker's own
dual-logging local cache. Loki is registered as a queryable per-organization `@landfall/signals`
source (`describeLogGroups`/`queryRange`/`queryInstant`/`listLabels`), following the exact six-
wiring-point pattern the prior feature established for Prometheus. **User Story 3 ships** — it is
not left conditional, since research.md R6/R10 resolved the gate spec.md FR-008 set —
and incident-triggering
needs **zero new trigger-pipeline code on Landfall's side**: Loki's own bundled ruler talks to the already-running
Alertmanager using the same Prometheus-compatible alerting API, so a log-based alerting rule flows
through the existing, already-live-verified `/triggers/alertmanager` webhook — a Loki-sourced
incident's provenance reads "Alertmanager", identical to how a Prometheus-sourced one already does
today. Both real containers were live-tested on the actual dev instance during planning (not
estimated): combined steady-state footprint ≈110-120MB, comfortably inside the host's real
available headroom — spec.md's second-EC2-instance escape hatch (FR-010) is not needed.

## Technical Context

**Language/Version**: TypeScript (NestJS, matching `libs/signals`/`libs/integrations` conventions)
for the plugin/adapter wiring; Loki and Promtail themselves are pre-built Go binaries run as
containers — no application code written for them, only their configuration.
**Primary Dependencies**: No new npm package. Container images: `grafana/loki:3.2.1` and
`grafana/promtail:3.2.1` — both confirmed live to publish `linux/arm64` manifests (research.md R2),
matching this instance's Graviton/t4g architecture, the same check already applied to every other
image in this stack.
**Storage**: Loki's own local chunks + TSDB index (filesystem storage, a docker named volume on the
instance's root disk — same ephemeral, single-instance posture as Prometheus's own TSDB), bounded
by a 24h retention window enforced by `compactor.retention_enabled: true` +
`delete_request_store: filesystem` — **not** `limits_config.retention_period` alone, which is
inert without the compactor flag (research.md R4, corrected by the senior design review). No new
Postgres/Redis usage, no new Prisma migration — this data never becomes Landfall's own tenant data
model (data-model.md).
**Testing**: A plugin test for `LokiPlugin` mirroring `prometheus.plugin.spec.ts`'s shape (RAW
passthrough, throw-on-failure); an adapter test for `LokiIntegrationAdapter.verify()` mirroring
`prometheus-adapter.spec.ts`. No new controller/guard/service tests are needed — User Story 3 adds
no new trigger-pipeline code (research.md R6).
**Target Platform**: Linux containers (arm64/Graviton) on the existing dev EC2 app instance
(`t4g.small`) via docker-compose, plus local dev parity behind the existing `observability`
compose profile (`deploy/docker/docker-compose.yml` already hosts otel-collector/tempo/prometheus/
alertmanager/grafana there — Loki and Promtail are two more services in the same place).
**Project Type**: Extension of the existing NestJS monorepo (`libs/signals`, `libs/integrations`,
`apps/core-api/src/signals`, `apps/core-api/src/integrations`, `apps/docs`) + Terraform
(`deploy/aws/modules/app_instance`) + the existing `deploy/observability` configs and
`deploy/docker/docker-compose.yml`. No new app/service.
**Performance Goals**: Dev-scale only — no throughput target beyond "keeps up with this box's own
request volume," the same bar the prior feature set for Prometheus.
**Constraints**:
- Must fit within the RAM already shared by the Collector/Prometheus/Alertmanager containers on
  the existing `t4g.small` (1.8GB total, per research.md R3's live `free -h`) — **live-confirmed to
  fit** (≈110-120MB combined for Loki+Promtail against ≈243-325Mi real available headroom); the
  second-Free-Tier-EC2-instance escape hatch (spec.md FR-010) is not exercised.
- Reachable only from other containers on the same host — no `ports:` mapping, no Caddy route,
  same absence-based isolation as the Collector/Prometheus/Alertmanager containers (no dedicated
  security group exists for any of them; all containers on this instance share one host SG).
- Rendered config must respect the 8192-character per-SSM-parameter ceiling (research.md R8) —
  not a real constraint here given how small Loki's and Promtail's configs are, but the delivery
  mechanism itself (per-file SSM parameter, comment-stripped) is unchanged from the prior feature.
- Adds no more than ~$2/month to AWS spend (no managed service, no additional EBS beyond the
  existing root volume's 22G free — research.md R3).
- Any outbound alerting call this feature adds must target Landfall's real public API domain
  (spec.md FR-008a) — inherited automatically and requires no new verification, since Loki's ruler
  calls the already-running, already-verified Alertmanager, not Landfall directly
  (contracts/loki-ruler-triggering.md).
- No regression to core-api's existing `awslogs` CloudWatch logging (spec.md FR-009,
  FR-002) — live-confirmed: Promtail reads via the Docker Engine API's dual-logging cache, not by
  changing or duplicating the configured driver (research.md R1).
- Must not trip `landfall-dev-log-ingest-daily` (34 MB/day, already tripped once by a different
  service — research.md R12): three mitigations are mandatory, not optional — Promtail drops
  `loki`/`promtail` from its own Docker-SD discovery, both containers run at `log_level: warn`, and
  both get a 3-day (not default 7-day) CloudWatch retention tier.
- Promtail's read-only Docker-socket mount is a real, bounded security exception, not a neutral
  implementation detail (research.md R13) — see Constitution Check, Principle II.
**Scale/Scope**: Single dev environment, self-monitoring Landfall's own service behavior (starting
with core-api's logs only) — not itself customer incident data, but built as the same reusable
pattern a customer's own Loki would use to connect to Landfall.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)** — PASS. Loki/Promtail are the CNCF-adjacent,
  proven-OSS choice for log aggregation paired with an already-adopted Prometheus/Alertmanager
  stack (the constitution's own "self-observability via OpenTelemetry + Prometheus/Grafana"
  decision, now extended to logs) — not a bespoke log pipeline. Self-hosted (not AWS-managed —
  there is no direct AWS-managed Loki equivalent; the nearest would be CloudWatch Logs Insights,
  which core-api already writes to via `awslogs` and which is precisely what this feature adds
  agent-queryability *beyond*, per the same self-hosted/cost reasoning the prior feature recorded
  for Prometheus vs. AMP) was the only real choice, not a build-vs-buy debate re-litigated here.
- **Principle II (Security & Multi-Tenant Isolation)** — **PASS with a bounded, recorded exception
  (corrected by the senior design review — R13)**. On the trigger side this feature genuinely is
  a simplification: no new authenticated webhook endpoint, no new secret, no new Prisma migration
  (data-model.md) — the one piece that would have needed the authenticated-webhook-guard treatment
  (Loki's alerting) instead reuses the existing, already-hardened Alertmanager path verbatim
  (research.md R6, contracts/loki-ruler-triggering.md). But Promtail's read-only bind mount of
  `/var/run/docker.sock` is a **new, real privilege boundary** the original Constitution Check did
  not name: the socket grants full Docker-daemon control (`:ro` constrains only the socket file,
  not the API reachable through it — R13), which on this box means visibility into every other
  container's environment. Accepted because no alternative satisfies FR-002 (no core-api logging
  change) and FR-009 (no CloudWatch regression) together (research.md R1/R13), and the blast radius
  is bounded (a stock upstream image, no inbound network path, on an instance that already runs
  `docker compose` as root via SSM) — but this is a recorded exception, not a simplification, and
  the docker-socket-proxy mitigation is tracked below under "Deferred, with reason" rather than
  silently accepted as final. The Loki/Promtail containers otherwise hold no tenant/customer data —
  they observe Landfall's own service behavior only, the same posture already accepted for
  Prometheus.
- **Principle III (Scale & Statelessness)** — Loki is inherently stateful (local chunks/TSDB), an
  accepted, existing-pattern exception — the identical posture already accepted for Prometheus and
  RDS/ElastiCache in this same disposable-dev-environment. Not a new violation.
- **Principle IV (Event-Sourced Truth & Auditability)** — PASS. Loki's ruler only ever *opens* an
  incident through the existing shared trigger pipeline (via Alertmanager, unchanged), which
  already produces the timeline event + provenance. No new audit mechanism needed, and — unlike
  the prior feature — no new persisted authentication material to audit the issuance of, either.
- **Principle V (Human-in-the-Loop)** — PASS. This feature performs no remediation — read-only
  log access plus (optionally) raising a trigger, which is read/observe/notify, not a
  state-changing action requiring an approval gate.
- **Principle VI (Monorepo & NestJS)** — PASS. All application code lands inside the existing
  monorepo's established libs (`libs/signals`, `libs/integrations`), no new service/repo.
- **Principle VII (SDD, Test-Backed)** — PASS. spec.md's FRs are testable; this plan carries
  concrete test-file placements (Technical Context above); contracts/ are written before
  implementation, matching the prior feature's own precedent.
- **Integration requirements (v1.2.0/v1.4.0), all parts**:
  1. **Docs page** — spec.md FR-006. `apps/docs/src/pages/integrations/Loki.tsx` (new, four
     wiring points: the page itself, a `nav.ts` entry, an `App.tsx` route, a `DocsIndex.tsx` card
     — the same four-point pattern the senior design review established for the prior feature),
     with real screenshots captured during `quickstart.md`'s live-execution pass — **no
     placeholder state committed at any point** (research.md R7), unlike the prior feature's
     initial ship.
  2. **Dynamic agent access** — spec.md FR-004. The real chain, matching the prior feature's
     corrected understanding: `ConfigStore` → `SOURCE_TO_INTEGRATION` →
     `TenantCredentialResolver.buildRegistry()` → `createPluginRegistry()`, plus an
     `IntegrationAdapter` so a connection can exist at all — six wiring points total, enumerated
     in `contracts/loki-signal-plugin.md`. "Zero agent-side special-casing" holds structurally
     (`opening-context.ts` grants a `loki/query` scope slot per configured source with no
     per-provider code) — the same structural guarantee already verified for Prometheus.
  3. **Incident triggering** — spec.md FR-008/FR-008a. Reuses the existing pipeline **more
     completely than the prior feature itself did**: zero new controller/guard/service/migration
     files, because Loki's ruler is itself a caller into the already-existing Alertmanager, not a
     new caller into Landfall (research.md R6, contracts/loki-ruler-triggering.md). Constitution
     item 3's "own subsection under the docs site's Triggering integrations section" is satisfied
     by a short, non-forking addition to the existing `apps/docs/src/pages/triggering/Alertmanager.tsx`
     — appropriate because the delivering system genuinely is unchanged, not a shortcut around the
     requirement.
  4. **Architecture page** — spec.md FR-007, updating `apps/docs/src/pages/architecture/Integrations.tsx`.
     Same page as the prior feature updated, extended again rather than forked.
  5. **Local runnability** — spec.md's implicit local-dev requirement (constitution v1.4.0). Both
     containers join the existing `observability` compose profile in `deploy/docker/docker-compose.yml`,
     the same profile Prometheus/Collector/Alertmanager/Tempo/Grafana already run behind — no new
     profile-gate decision to make (the prior feature's own "Deferred, with reason" item on this
     question is inherited as-is, not reopened here).
- **Mandatory senior design review (v1.3.0)**: scheduled next, before `/speckit-tasks` — see
  "Senior design review" note below this plan is submitted for.

**Result**: No Complexity Tracking entries needed — every principle either passes cleanly or
carries an already-precedented, non-novel exception (Loki's local storage statefulness, matching
Prometheus's and RDS/ElastiCache's own single-instance posture). This feature is, if anything,
architecturally lighter than the prior one: no new persisted state, no new authenticated endpoint.

## Deferred, with reason

*(Corrected by the senior design review — the original "None" did not survive R9/R12/R13.)* The
two biggest unknowns going into Phase 0 — does the log-shipping mechanism even work against an
`awslogs`-driven container, and does Loki+Promtail fit in the remaining RAM — were both resolved
with a **live** test against the real dev instance (research.md R1-R3), not deferred. Three other
items surfaced by the review genuinely have no clean resolution yet and are recorded here rather
than glossed over:

- **Docker-socket-proxy sidecar (R13).** Promtail's `/var/run/docker.sock` mount is a real,
  bounded privilege exception (Constitution Check, Principle II), not a false one. The clean fix —
  a `tecnativa/docker-socket-proxy` sidecar restricted to `CONTAINERS=1`/`GET`-only, with Promtail
  pointed at the proxy instead of the raw socket — genuinely makes the access read-only. Deferred
  rather than built now: it is a third container and a fourth config file for a risk this plan
  judges acceptable at today's single-tenant-dev-box, single-socket-consumer scale. Revisit if a
  second socket consumer ever appears, or if this instance stops being a single-tenant dev box.
- **SSM boot-path refactor (R9).** `user_data.sh.tftpl`'s per-parameter-name SSM fetch list means
  this feature (like the prior one) forces a full dev-instance replacement
  (`user_data_replace_on_change = true`) rather than a targeted `redeploy_compose` apply. Replacing
  it with a single `aws ssm get-parameters-by-path /landfall-compose/${environment}/` loop would
  make every *future* config-file addition replacement-free. Deferred because it is a change to
  the boot path of the only dev instance, and bundling a boot-path refactor into a feature that
  already forces one replacement doubles the blast radius of a bad apply. Recorded here so the
  third feature to hit this cost has the argument already written.
- **Promtail lag/backlog visibility (spec.md edge case, previously unanswered).** spec.md's edge
  cases ask directly: "if the log-shipping pipeline falls behind or drops logs under load, does
  the investigator agent get a misleadingly 'clean' empty result, or a visible signal that
  ingestion is behind?" As designed, the answer is the former — neither the `LokiPlugin` nor the
  agent's capability list surfaces Promtail's own ingestion lag; a query against a time window
  Promtail hasn't caught up to yet is indistinguishable from a time window with genuinely no logs.
  No FR requires closing this gap, and building a lag-surfacing mechanism (e.g. exposing
  Promtail's own `promtail_read_bytes_total`/position-file lag as a queryable signal) is
  disproportionate to a single-source, dev-scale deployment. Deferred, named explicitly rather than
  left as an unstated assumption: a future feature revisiting log-source reliability should treat
  this as its starting question, not rediscover it.

## Project Structure

### Documentation (this feature)

```text
specs/20260821-160438-loki/
├── plan.md                          # This file
├── research.md                      # Phase 0 output
├── data-model.md                    # Phase 1 output
├── quickstart.md                    # Phase 1 output
├── checklists/                      # Phase 1 output
├── contracts/                       # Phase 1 output
│   ├── loki-signal-plugin.md
│   └── loki-ruler-triggering.md
└── tasks.md                         # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
# ---- Infrastructure (AWS) ----
deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl
    # ADD loki and promtail service blocks. NO `ports:` on either (only caddy publishes host
    # ports). promtail needs a read-only bind mount of /var/run/docker.sock (research.md R2/R13) —
    # the ONLY container on this instance needing that access; a terse comment must note the
    # socket is functionally root on the host, `:ro` notwithstanding (R13) — this file is
    # comment-stripped/8192-char-capped at render time (R8: ~3.6KB headroom confirmed live, two
    # ~400-char blocks fit). Add a `loki-data:` named volume.
deploy/aws/modules/app_instance/templates/
  loki-config.yaml.tftpl        # NEW — single-binary mode, filesystem storage, `auth_enabled:
                                 # false` set EXPLICITLY (research.md R11 — do not inherit the
                                 # default), `compactor.retention_enabled: true` +
                                 # `delete_request_store: filesystem` (R4 — retention_period alone
                                 # deletes nothing), `server.log_level: warn` (R12), 24h retention,
                                 # + `ruler.alertmanager_url`/`enable_alertmanager_v2: true` (R10 —
                                 # mandatory, not optional; Alertmanager dropped the v1 API Loki's
                                 # ruler defaults to)
  promtail-config.yaml.tftpl    # NEW — docker_sd_configs against the host socket, relabel
                                 # container/job (research.md R2's proven config), PLUS a
                                 # relabel_configs DROP rule for container names matching
                                 # `loki`/`promtail` and `log_level: warn` (R12 — breaks the
                                 # self-discovery/rejection-logging feedback loop)
  loki-rules.yml.tftpl          # NEW — the LogQL alerting rule group (contracts/loki-ruler-
                                 # triggering.md); MUST be mounted at the tenant-scoped path
                                 # `/etc/loki/rules/fake/rules.yml`, not the directory root (R10 —
                                 # `fake` because `auth_enabled: false` makes that the literal
                                 # tenant id; a file at the root loads zero rule groups, silently)
deploy/aws/modules/app_instance/main.tf
    # NEW: one aws_ssm_parameter per config file, following the exact pattern the prior feature
    # established for otel-collector-config.yaml/prometheus.yml/alertmanager.yml — add to
    # null_resource.redeploy_compose's depends_on and SSM fetch commands, sha256 trigger per file.
deploy/aws/modules/app_instance/templates/user_data.sh.tftpl
    # NEW: the same fetch lines, for first boot. NOTE (research.md R8/R9): this file sits inside
    # `user_data_replace_on_change = true` (main.tf:277) — this change FORCES a full dev app
    # instance replacement, not a targeted redeploy. See "Deferred, with reason" for the boot-path
    # refactor that would avoid this on the NEXT feature, and quickstart.md for what the
    # replacement costs (named volumes lost: prometheus-data/alertmanager-data/nats-data; RDS/
    # ElastiCache/Caddy's ACME volume survive).
deploy/aws/envs/dev/main.tf
    # UPDATED (research.md R9 — CORRECTED from the original "no new variables expected", which was
    # wrong in the way that produces a dead deployment): `module "logging"`'s `services` list MUST
    # gain `"loki"` and `"promtail"` — `awslogs-create-group: "false"` means a container whose log
    # group isn't already a Terraform-managed group never starts. SHOULD also add
    # `retention_days = { loki = 3, promtail = 3 }` (R9/R12 — the "volume, not value" tier the rest
    # of the observability stack uses; omitting it is not fatal but doubles CloudWatch cost for
    # telemetry-about-telemetry). No new secret variable (research.md R6 holds).

# ---- Local dev (join the existing observability profile) ----
deploy/observability/loki-config.yaml       # NEW — same auth_enabled/compactor/log_level/ruler
                                             # settings as the AWS template above
deploy/observability/promtail-config.yaml   # NEW — same self-discovery drop rule as above
deploy/observability/loki-rules.yml         # NEW — same `fake/` tenant-path requirement applies
                                             # to the local bind mount path
deploy/observability/grafana/provisioning/datasources/datasources.yaml
    # UPDATED — add a Loki datasource entry (5 lines, mirrors the existing Prometheus/Tempo
    # entries) so local Grafana Explore can browse logs too. Small completeness win, not FR-gated.
deploy/docker/docker-compose.yml
    # ADD loki and promtail services, both behind the existing `observability` profile — no new
    # profile-gate decision (inherited from the prior feature, see Constitution Check item 5).

# ---- Loki as a signals source (six wiring points — contracts/loki-signal-plugin.md) ----
libs/signals/src/plugins/loki/loki.plugin.ts                # NEW — SourcePlugin. `describeLogGroups`
                                                               # MUST read `logGroupNamePrefix` from
                                                               # params (research.md R5 — that's the
                                                               # actual param name the shortcut tool
                                                               # sends, not `label`) and filter by
                                                               # it; `label` accepted separately for
                                                               # generic query_metric callers.
                                                               # LokiPluginConfig gains an optional
                                                               # `tenantId`, sent as `X-Scope-OrgID`
                                                               # on every request when present
                                                               # (research.md R11).
libs/signals/src/plugins/loki/loki.plugin.spec.ts            # NEW
libs/signals/src/plugins/index.ts                            # UPDATED — export it
libs/signals/src/proxy/proxy.ts                               # UPDATED — SignalsProxyConfig.loki
                                                               # + the createPluginRegistry arm
libs/integrations/src/loki-adapter.ts                         # NEW — IntegrationAdapter (baseUrl +
                                                               # optional tenantId + optional auth)
                                                               # with verify(). verify() MUST call
                                                               # `/loki/api/v1/labels`, NOT `/ready`
                                                               # (research.md R11 — `/ready`
                                                               # responds before tenancy/auth is
                                                               # checked, so it cannot detect the
                                                               # exact failure spec.md US2
                                                               # acceptance scenario 2 forbids
                                                               # shipping unverified).
libs/integrations/src/loki-adapter.spec.ts                    # NEW
libs/integrations/src/index.ts                                 # UPDATED — export it
apps/core-api/src/integrations/integrations.service.ts        # UPDATED — .register(new LokiIntegrationAdapter())
apps/core-api/src/signals/tenant-credential-resolver.ts       # UPDATED — SOURCE_TO_INTEGRATION entry
                                                               # + a buildRegistry() arm
apps/web/src/lib/sourceMeta.ts                                 # UPDATED (optional — has a graceful
                                                               # fallback, matching Prometheus's own)

# ---- Docs (four wiring points for the new page; a short addition to an existing one) ----
apps/docs/src/pages/integrations/Loki.tsx             # NEW setup guide, WITH real screenshots
                                                       # from the outset (research.md R7)
apps/docs/src/pages/triggering/Alertmanager.tsx       # UPDATED — short addition noting Loki's
                                                       # ruler as a second caller into the same
                                                       # webhook (contracts/loki-ruler-triggering.md);
                                                       # NOT a new page (constitution item 4)
apps/docs/src/nav.ts                                  # UPDATED — a PAGES entry for Loki.tsx
apps/docs/src/App.tsx                                 # UPDATED — a route for Loki.tsx
apps/docs/src/pages/DocsIndex.tsx                     # UPDATED — a card for Loki.tsx
apps/docs/src/pages/architecture/Integrations.tsx     # UPDATED, not forked
```

**Structure Decision**: No new app/service — this extends `libs/signals`, `libs/integrations`,
`apps/core-api/src/signals`, `apps/core-api/src/integrations`, `apps/docs`, and the existing
`deploy/aws` Terraform + `deploy/observability` configs, following each area's own established
per-provider file shape. The precedent followed is `prometheus` itself (the most recently added
signals source, same six-wiring-point shape) for the plugin/adapter side, and — deliberately, per
research.md R6 — **no** trigger-pipeline precedent is followed for triggering, because none is
needed: Loki's ruler is a config-level integration into the already-existing Alertmanager, not a
new code-level integration into Landfall.

## Complexity Tracking

*No entries — see Constitution Check above; no principle violation requires justification. This
feature is architecturally simpler than its predecessor: no new persisted state, no new
authenticated endpoint, no new Prisma migration.*
