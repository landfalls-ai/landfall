# Implementation Plan: Self-Hosted Loki Log Aggregation

**Branch**: `20260821-160438-loki` | **Date**: 2026-08-21 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260821-160438-loki/spec.md`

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
wiring-point pattern the prior feature established for Prometheus. Incident-triggering (User Story
3) needs **zero new trigger-pipeline code**: Loki's own bundled ruler talks to the already-running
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
by a 24h retention window (research.md R4). No new Postgres/Redis usage, no new Prisma migration —
this data never becomes Landfall's own tenant data model (data-model.md).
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
- **Principle II (Security & Multi-Tenant Isolation)** — PASS, and this feature is a **net
  simplification** on this principle versus the prior one: it adds no new authenticated webhook
  endpoint, no new secret, no new Prisma migration (data-model.md) — the one piece that would have
  needed the authenticated-webhook-guard treatment (Loki's alerting) instead reuses the existing,
  already-hardened Alertmanager path verbatim (research.md R6, contracts/loki-ruler-triggering.md).
  The Loki/Promtail containers hold no tenant/customer data — they observe Landfall's own service
  behavior only, the same posture already accepted for Prometheus.
- **Principle III (Scale & Statelessness)** — Loki is inherently stateful (local chunks/TSDB), an
  accepted, existing-pattern exception — the identical posture already accepted for Prometheus and
  RDS/ElastiCache in this same disposable-dev-environment. Not a new violation.
- **Principle IV (Event-Sourced Truth & Auditability)** — PASS. If User Story 3 ships, Loki's
  ruler only ever *opens* an incident through the existing shared trigger pipeline (via
  Alertmanager, unchanged), which already produces the timeline event + provenance. No new audit
  mechanism needed, and — unlike the prior feature — no new persisted authentication material to
  audit the issuance of, either.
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

None. Unlike the prior feature, this plan carries no open design fork or unverified assumption
into implementation — the two biggest unknowns going in (does the log-shipping mechanism even
work against an `awslogs`-driven container, and does Loki+Promtail fit in the remaining RAM) were
both resolved with a **live** test against the real dev instance during Phase 0 research
(research.md R1-R3), not deferred to a later live-execution pass the way the prior feature's FR-008a
hairpin check and profile-gate decision were.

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
    # ports). promtail needs a read-only bind mount of /var/run/docker.sock (research.md R2) —
    # the ONLY container on this instance needing that access; scope it narrowly and note why in
    # a terse comment (this file is comment-stripped/8192-char-capped at render time).
deploy/aws/modules/app_instance/templates/
  loki-config.yaml.tftpl        # NEW — single-binary mode, filesystem storage, 24h retention
                                 # (research.md R4), + ruler.alertmanager_url if US3 ships
  promtail-config.yaml.tftpl    # NEW — docker_sd_configs against the host socket, relabel
                                 # container/job (research.md R2's proven config)
  loki-rules.yml.tftpl          # NEW, only if US3 ships — the LogQL alerting rule group
                                 # (contracts/loki-ruler-triggering.md)
deploy/aws/modules/app_instance/main.tf
    # NEW: one aws_ssm_parameter per config file, following the exact pattern the prior feature
    # established for otel-collector-config.yaml/prometheus.yml/alertmanager.yml — add to
    # null_resource.redeploy_compose's depends_on and SSM fetch commands, sha256 trigger per file.
deploy/aws/modules/app_instance/templates/user_data.sh.tftpl
    # NEW: the same fetch lines, for first boot.
deploy/aws/envs/dev/main.tf
    # No new variables expected — this feature adds no new secret (research.md R6 — unlike the
    # prior feature's alertmanager_webhook_secret, there is nothing new to wire through here).

# ---- Local dev (join the existing observability profile) ----
deploy/observability/loki-config.yaml       # NEW
deploy/observability/promtail-config.yaml   # NEW
deploy/observability/loki-rules.yml         # NEW, only if US3 ships
deploy/observability/grafana/provisioning/datasources/datasources.yaml
    # UPDATED — add a Loki datasource entry (5 lines, mirrors the existing Prometheus/Tempo
    # entries) so local Grafana Explore can browse logs too. Small completeness win, not FR-gated.
deploy/docker/docker-compose.yml
    # ADD loki and promtail services, both behind the existing `observability` profile — no new
    # profile-gate decision (inherited from the prior feature, see Constitution Check item 5).

# ---- Loki as a signals source (six wiring points — contracts/loki-signal-plugin.md) ----
libs/signals/src/plugins/loki/loki.plugin.ts                # NEW — SourcePlugin
libs/signals/src/plugins/loki/loki.plugin.spec.ts            # NEW
libs/signals/src/plugins/index.ts                            # UPDATED — export it
libs/signals/src/proxy/proxy.ts                               # UPDATED — SignalsProxyConfig.loki
                                                               # + the createPluginRegistry arm
libs/integrations/src/loki-adapter.ts                         # NEW — IntegrationAdapter (baseUrl +
                                                               # optional auth) with verify()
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
