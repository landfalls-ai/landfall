# Implementation Plan: Self-Hosted Grafana Integration

**Branch**: `20260822-124217-grafana` | **Date**: 2026-08-22 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260822-124217-grafana/spec.md`

## Summary

Grafana has never been a documented, agent-reachable, or trigger-capable Landfall integration —
only a local-dev-only container exists today, for internal contributor dashboards. This feature
makes it a real, customer-facing integration, on the same self-hosted, VPC-internal-only footing as
every other feature in this observability sequence. Two live-verified findings from planning
research shaped the design decisively: (1) `POST /api/ds/query`, authenticated with a Grafana
service account token, really does let the investigator agent query through Grafana to any
datasource it has configured (Prometheus, Loki, or anything else Landfall has no native plugin
for) — genuinely new reach beyond directly connecting Prometheus/Loki, confirmed against a real
Grafana 11.4.0 container; (2) Grafana's own "Alertmanager" contact-point type, tested live against
a real `prom/alertmanager:v0.28.1` container (the exact version this stack pins), pushes fired
alerts directly into Alertmanager's own ingestion API with zero extra configuration — meaning User
Story 3 reuses the existing Alertmanager pipeline exactly like Loki's ruler already does, with
**zero new Landfall-facing trigger code**. This feature is also the vehicle for a docs-quality gap
found retroactively on the three prior features in this sequence: every existing screenshot showed
only Landfall's own side of a connection, never the third-party application being configured — this
feature adds a real Grafana-side service-account-token-creation screenshot (token value redacted
before the file is ever saved) as the missing example of that pattern.

## Technical Context

**Language/Version**: TypeScript (NestJS, matching `libs/signals`/`libs/integrations` conventions)
for the plugin/adapter wiring; Grafana itself is a pre-built binary run as a container — no
application code written for it, only its configuration.
**Primary Dependencies**: No new npm package. Container image: `grafana/grafana:11.4.0` — the exact
tag already pinned in `deploy/docker/docker-compose.yml`'s local-dev service, confirmed live to
publish a `linux/arm64` manifest (research.md R6), matching this instance's Graviton/t4g
architecture.
**Storage**: Grafana's own SQLite-backed config store (a docker named volume, ephemeral — same
posture as every other service on this instance). No new Postgres/Redis usage, no new Prisma
migration — this data never becomes Landfall's own tenant data model (data-model.md).
**Testing**: A plugin test for `GrafanaPlugin` mirroring `loki.plugin.spec.ts`'s shape (RAW
passthrough, throw-on-failure, explicit assertion that `queryDatasource`'s response is passed
through as Grafana's own Data Frame shape without reinterpretation); an adapter test for
`GrafanaIntegrationAdapter.verify()` mirroring `loki-adapter.spec.ts` (asserting `/api/datasources`
is called, not `/api/health`). No new controller/guard/service tests are needed — User Story 3 adds
no new trigger-pipeline code (research.md R4).
**Target Platform**: Linux containers (arm64/Graviton) on the existing dev EC2 app instance
(`t4g.small`) via docker-compose, plus local dev parity behind the existing `observability` compose
profile — Grafana already runs there; this feature makes it agent-reachable and trigger-capable,
not merely present.
**Project Type**: Extension of the existing NestJS monorepo (`libs/signals`, `libs/integrations`,
`apps/core-api/src/signals`, `apps/core-api/src/integrations`, `apps/docs`) + Terraform
(`deploy/aws/modules/app_instance`) + the existing `deploy/observability` configs and
`deploy/docker/docker-compose.yml`. No new app/service.
**Performance Goals**: Dev-scale only — no throughput target beyond "keeps up with this box's own
request volume," the same bar every prior feature in this sequence set.
**Constraints**:
- Must fit within the RAM already shared by the five existing observability containers on the
  `t4g.small` (research.md R6: ≈89MB local ballpark for Grafana alone, against the several-hundred-
  MB headroom the Loki feature's own live measurement found — to be re-confirmed on the real
  instance during implementation, not merely inferred).
- Reachable only from other containers on the same host — no `ports:` mapping, no Caddy route —
  the same absence-based isolation every other container on this instance already uses. Local dev's
  own Grafana publishes `3300:3000` for contributor convenience; the AWS template must not carry
  that mapping over.
- Grafana's AWS datasource provisioning lists Prometheus and Loki only — **not** Tempo, which does
  not exist in the AWS deployment (research.md R7; no trace store runs there, confirmed by the OTel
  Collector feature's own research).
- Any outbound alerting call this feature adds must target Landfall's real public API domain
  (spec.md FR-007a) — inherited automatically and requires no new verification, since Grafana's
  Unified Alerting calls the already-running, already-verified Alertmanager, not Landfall directly
  (research.md R4, contracts/grafana-alertmanager-triggering.md).
- No regression to the existing OTel Collector/Prometheus/Alertmanager/Loki/Promtail containers
  (spec.md FR-008) — the FR-009-equivalent regression check every prior feature in this sequence
  has run.
- The service-account token, once created on Grafana's own side, must never be displayed back by
  Landfall after initial entry (spec.md FR-010) — the same discipline already applied to
  Prometheus's/Loki's bearer tokens and Alertmanager's webhook secret.
**Scale/Scope**: Single dev environment, self-monitoring Landfall's own service behavior via
whatever Grafana itself is configured to visualize — not itself customer incident data, but built
as the same reusable pattern a customer's own Grafana would use to connect to Landfall.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)** — PASS. Grafana is the CNCF-adjacent, proven-OSS
  visualization layer already named in the constitution's own "self-observability via OpenTelemetry
  + Prometheus/Grafana" decision — this feature is the first real implementation of the Grafana
  half of a decision the constitution already made, not a new buy-vs-build debate. Self-hosted for
  the same cost reasoning as the rest of this sequence (no AWS-managed Grafana equivalent exists at
  comparable cost — Amazon Managed Grafana bills per active user/month, disproportionate for a
  single-operator dev environment).
- **Principle II (Security & Multi-Tenant Isolation)** — PASS. No new authenticated webhook
  endpoint, no new secret-hash column, no new Prisma migration — the trigger side reuses the
  existing Alertmanager pipeline verbatim (research.md R4). The one genuine new credential this
  feature introduces is the customer-supplied Grafana service account token itself, handled with
  the same secret-field discipline (never displayed back, FR-010) already applied to every other
  bearer-token-shaped credential in this codebase. Read-only enforcement is defense-in-depth, not
  single-layer: Grafana's own `Viewer` role rejects write calls independently of what Landfall
  itself chooses to call (research.md R3, live-verified with a real 403).
- **Principle III (Scale & Statelessness)** — Grafana is inherently stateful (its own SQLite-backed
  config store), an accepted, existing-pattern exception — the identical posture already accepted
  for Prometheus, Loki, and RDS/ElastiCache in this same disposable-dev-environment. Not a new
  violation.
- **Principle IV (Event-Sourced Truth & Auditability)** — PASS. If User Story 3 ships, Grafana's
  Unified Alerting only ever *opens* an incident through the existing shared trigger pipeline (via
  Alertmanager, unchanged), which already produces the timeline event + provenance. No new audit
  mechanism needed.
- **Principle V (Human-in-the-Loop)** — PASS. This feature performs no remediation — read-only
  datasource-proxy access plus (optionally) raising a trigger, which is read/observe/notify, not a
  state-changing action requiring an approval gate.
- **Principle VI (Monorepo & NestJS)** — PASS. All application code lands inside the existing
  monorepo's established libs (`libs/signals`, `libs/integrations`), no new service/repo.
- **Principle VII (SDD, Test-Backed)** — PASS. spec.md's FRs are testable; this plan carries
  concrete test-file placements (Technical Context above); contracts/ are written before
  implementation, matching every prior feature's own precedent.
- **Integration requirements (v1.2.0/v1.4.0), all parts**:
  1. **Docs page** — spec.md FR-005. `apps/docs/src/pages/integrations/Grafana.tsx` (new, four
     wiring points: the page itself, a `nav.ts` entry, an `App.tsx` route, a `DocsIndex.tsx` card),
     with real screenshots captured during `quickstart.md`'s live-execution pass — including, for
     the first time in this sequence, a real third-party credential-creation screenshot (the
     service-account-token screen), with the token value redacted before the image file is ever
     saved (research.md R8). No placeholder state committed at any point.
  2. **Dynamic agent access** — spec.md FR-002. The established chain: `ConfigStore` →
     `SOURCE_TO_INTEGRATION` → `TenantCredentialResolver.buildRegistry()` → `createPluginRegistry()`,
     plus an `IntegrationAdapter` so a connection can exist at all — six wiring points total,
     enumerated in `contracts/grafana-signal-plugin.md`. "Zero agent-side special-casing" holds
     structurally (`opening-context.ts` grants a `grafana/query` scope slot per configured source
     with no per-provider code) — the same structural guarantee already verified for Prometheus and
     Loki.
  3. **Incident triggering** — spec.md FR-007/FR-007a. Reuses the existing pipeline completely:
     zero new controller/guard/service/migration files, because Grafana's Unified Alerting is
     itself a caller into the already-existing Alertmanager's ingestion API, not a new caller into
     Landfall (research.md R4, contracts/grafana-alertmanager-triggering.md). Constitution item 3's
     "own subsection under the docs site's Triggering integrations section" is satisfied by a
     short, non-forking addition to the existing
     `apps/docs/src/pages/triggering/Alertmanager.tsx` — appropriate because the delivering system
     genuinely is unchanged, not a shortcut around the requirement.
  4. **Architecture page** — spec.md FR-006, updating `apps/docs/src/pages/architecture/Integrations.tsx`.
     Same page every prior feature in this sequence updated, extended again rather than forked.
  5. **Local runnability** — spec.md's implicit local-dev requirement (constitution v1.4.0).
     Grafana already runs behind the existing `observability` compose profile — no new
     profile-gate decision to make; this feature adds the missing wiring (service account token,
     wizard connection, Alertmanager contact point) rather than the container itself.
- **Mandatory senior design review (v1.3.0)**: scheduled next, before `/speckit-tasks`.

**Result**: No Complexity Tracking entries needed — every principle either passes cleanly or
carries an already-precedented, non-novel exception (Grafana's own config-store statefulness,
matching Prometheus's/Loki's/RDS's/ElastiCache's own single-instance posture). Like the Loki
feature before it, this feature is architecturally lighter on the trigger side than the original
OTel Collector feature that built the Alertmanager pipeline from scratch: no new persisted state,
no new authenticated endpoint.

## Deferred, with reason

None identified during planning — the two biggest unknowns going in (does `/api/ds/query` actually
let an agent reach arbitrary Grafana-configured datasources, and does Grafana's "Alertmanager"
contact point actually reuse the existing Alertmanager rather than needing new Landfall code) were
both resolved with a **live** test against real throwaway containers during Phase 0 research
(research.md R1/R4), not deferred to the live-AWS execution pass. The real-instance RAM measurement
(research.md R6) is explicitly *not* claimed as settled from the local ballpark alone — Phase 2's
own implementation task re-confirms it live, the same discipline the Loki feature applied to its
own RAM claim.

## Project Structure

### Documentation (this feature)

```text
specs/20260822-124217-grafana/
├── plan.md                          # This file
├── research.md                      # Phase 0 output
├── data-model.md                    # Phase 1 output
├── quickstart.md                    # Phase 1 output
├── checklists/                      # Phase 1 output
├── contracts/                       # Phase 1 output
│   ├── grafana-signal-plugin.md
│   └── grafana-alertmanager-triggering.md
└── tasks.md                         # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
# ---- Infrastructure (AWS) ----
deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl
    # ADD a grafana service block. NO `ports:` mapping (only caddy publishes host ports; local
    # dev's own `3300:3000` mapping is a contributor convenience that must NOT carry over here).
    # Admin credentials via environment variables (GF_SECURITY_ADMIN_USER/PASSWORD), delivered
    # through the existing /landfall/${environment}/* SSM namespace + .env render — no new
    # delivery mechanism. Add a `grafana-data:` named volume.
deploy/aws/modules/app_instance/templates/
  grafana-datasources.yaml.tftpl   # NEW — Prometheus + Loki only (research.md R7 — no Tempo in AWS)
  grafana-contactpoints.yaml.tftpl # NEW, only if US3 ships this way — the landfall-alertmanager
                                   # contact point (contracts/grafana-alertmanager-triggering.md)
  grafana-notification-policy.yaml.tftpl # NEW — routes to the contact point above
  grafana-rules.yaml.tftpl        # NEW — the worked-example alert rule, service:/severity: labels
                                   # set explicitly (research.md R4's label requirements)
deploy/aws/modules/app_instance/main.tf
    # NEW: one aws_ssm_parameter per config file above, following the exact pattern every prior
    # feature in this sequence established — add to null_resource.redeploy_compose's depends_on
    # and SSM fetch commands, sha256 trigger per file. Unlike the Loki feature, this SHOULD NOT
    # need a user_data.sh.tftpl change (Grafana provisioning files are fetched by
    # redeploy_compose on every apply, the same as the four existing OTel/Prometheus/Alertmanager
    # config files, none of which needed first-boot-only delivery either) — confirm this holds
    # during implementation rather than assuming it forces another instance replacement.
deploy/aws/envs/dev/main.tf
    # UPDATED — add "grafana" to module.logging's services list (the same awslogs-create-group
    # requirement research.md's own precedent, R9 in the Loki feature, found the hard way).

# ---- Local dev (already running — wire it up, don't stand it up again) ----
deploy/observability/grafana/provisioning/datasources/datasources.yaml
    # Already has Prometheus/Tempo/Loki — no change needed for local dev specifically (Tempo IS
    # real locally, unlike AWS).
deploy/observability/grafana/provisioning/alerting/
  contactpoints.yaml              # NEW — local-dev mirror of the AWS contact point
  policies.yaml                   # NEW
  rules.yaml                      # NEW — same worked-example rule

# ---- Grafana as a signals source (six wiring points — contracts/grafana-signal-plugin.md) ----
libs/signals/src/plugins/grafana/grafana.plugin.ts           # NEW — SourcePlugin
libs/signals/src/plugins/grafana/grafana.plugin.spec.ts      # NEW
libs/signals/src/plugins/index.ts                            # UPDATED — export it
libs/signals/src/proxy/proxy.ts                               # UPDATED — SignalsProxyConfig.grafana
                                                               # + the createPluginRegistry arm
libs/integrations/src/grafana-adapter.ts                      # NEW — IntegrationAdapter (baseUrl +
                                                               # serviceAccountToken) with verify()
                                                               # against /api/datasources, NOT
                                                               # /api/health (research.md R2)
libs/integrations/src/grafana-adapter.spec.ts                 # NEW
libs/integrations/src/index.ts                                 # UPDATED — export it
apps/core-api/src/integrations/integrations.service.ts        # UPDATED — .register(new GrafanaIntegrationAdapter())
apps/core-api/src/signals/tenant-credential-resolver.ts       # UPDATED — SOURCE_TO_INTEGRATION entry
                                                               # + a buildRegistry() arm
apps/web/src/lib/sourceMeta.ts                                 # UPDATED (optional — has a graceful
                                                               # fallback, matching every prior
                                                               # source's own pattern)

# ---- Docs (four wiring points for the new page; a short addition to an existing one) ----
apps/docs/src/pages/integrations/Grafana.tsx          # NEW setup guide, WITH real screenshots
                                                       # from the outset, including the redacted
                                                       # token-creation shot (research.md R8)
apps/docs/src/pages/triggering/Alertmanager.tsx       # UPDATED — short addition noting Grafana's
                                                       # Unified Alerting as a third caller into
                                                       # the same webhook (contracts/grafana-
                                                       # alertmanager-triggering.md); NOT a new
                                                       # page (constitution item 4)
apps/docs/src/nav.ts                                  # UPDATED — a PAGES entry for Grafana.tsx
apps/docs/src/App.tsx                                 # UPDATED — a route for Grafana.tsx
apps/docs/src/pages/DocsIndex.tsx                     # UPDATED — a card for Grafana.tsx
apps/docs/src/pages/architecture/Integrations.tsx     # UPDATED, not forked
```

**Structure Decision**: No new app/service — this extends `libs/signals`, `libs/integrations`,
`apps/core-api/src/signals`, `apps/core-api/src/integrations`, `apps/docs`, and the existing
`deploy/aws` Terraform + `deploy/observability` configs, following each area's own established
per-provider file shape. The precedent followed is Loki's own contract (the most recently added
signals source, same six-wiring-point shape, same "reuse the existing Alertmanager" triggering
decision) — and, deliberately, this feature goes further than Loki's own trigger-side simplicity:
Loki needed new Terraform config files for its ruler; Grafana's contact point/policy/rules are
*also* new Terraform config files, but the underlying insight (zero new Landfall application code)
is identical.

## Complexity Tracking

*No entries — see Constitution Check above; no principle violation requires justification. Like
the Loki feature before it, this feature is architecturally simpler than the original OTel
Collector + Alertmanager feature that built the trigger pipeline from scratch: no new persisted
state, no new authenticated endpoint, no new Prisma migration.*
