# Implementation Plan: Self-Hosted Grafana Integration

**Branch**: `20260822-124217-grafana` | **Date**: 2026-08-22 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260822-124217-grafana/spec.md`

> **Reviewed and corrected 2026-08-22** under the constitution v1.3.0 mandatory senior design
> review. Every reuse/mechanism claim below was checked against the live source. The two
> highest-leverage claims split.
>
> **The triggering claim holds.** "Zero new Landfall-facing trigger code" was checked file by file
> — `alertmanager-webhook.guard.ts`, `alertmanager-webhook.controller.ts`, `normalize.ts`'s
> `normalizeAlertmanager`, `resolve.ts`'s `alertmanager` arm, `triggers.service.ts`'s
> `ingestAlertmanager` + `groupKey` dedup, and `alertmanager.yml.tftpl`'s **matcher-free** catch-all
> route — and none of them reads a Prometheus- or Loki-specific field. Everything the chain consumes
> is produced by Alertmanager itself when it notifies the `landfall` receiver, not by whatever
> pushed the alert in. The six signals wiring points, the `configSchema` field vocabulary,
> `VERIFY_BEFORE_SAVE`, `sourceMeta.ts`'s unknown-id fallback, and the "zero agent-side
> special-casing" structural claim all check out against the real files too.
>
> **The infrastructure-delivery claim does not.** Six corrections that change *work*, not wording:
> - **`user_data.sh.tftpl` DOES need Grafana's fetch lines, and this feature DOES force a dev
>   instance replacement** (research.md R9). The plan's supporting parenthetical — that the four
>   existing OTel/Prometheus/Alertmanager config files "never needed first-boot-only delivery
>   either" — is false: all four (and Loki's three) are fetched in **both** `redeploy_compose`
>   *and* `user_data.sh.tftpl`. Omitting the second half leaves a silent first-boot gap *and* a
>   compounding hard failure that aborts every future redeploy under `set -e`. This is the **third**
>   feature to pay this cost, exactly as the Loki plan's own deferred boot-path-refactor entry
>   predicted.
> - **The worked-example alert rule would ATTACH, never OPEN** (research.md R4). It reused
>   `CoreApiElevatedErrorRate`, the name `prometheus-rules.yml.tftpl` already uses, while
>   Alertmanager groups on `alertname` and the dedup query has no open/closed predicate — so the
>   Grafana-sourced alert would land on the Prometheus-sourced incident permanently. Renamed.
> - **`deploy/docker/docker-compose.yml` was missing from the file list** (research.md R10). Local
>   Grafana mounts only `provisioning/datasources` and `provisioning/dashboards`, not
>   `provisioning/alerting` — so the local-dev alerting files would never be read, and constitution
>   item 5 (local runnability) would be unmet for User Story 3. That block also enables **anonymous
>   Admin**, which must not carry over to AWS; the plan had flagged only the port mapping.
> - **The Summary's screenshot claim was false** (research.md R8). Third-party
>   credential-creation screenshots already ship (Coralogix, PagerDuty, Datadog, GitHub), and
>   Coralogix's was *retroactively* masked in commit `2ff7ef9`. That is a precedent to follow —
>   and the real lesson is "mask before the first commit," not "this pattern is new."
> - **`module.logging` needs `grafana = 3` in `retention_days`**, not just the `services` entry
>   (research.md R9) — the 7-day default against a live 34 MB/day ingest alarm.
> - **Grafana's admin credential needs a `module.secrets` parameter and `$${...}` interpolation,
>   never `env_file: [.env]`** (research.md R11), which would hand every Landfall secret to a
>   third-party container.
>
> Two claims were **measured** rather than asserted (research.md R12): the compose file's remaining
> SSM headroom (3,580 of 8,192 chars free on the dev render — a Grafana block fits comfortably) and
> isolation-by-absence (`Caddyfile.tftpl` mentions none of the observability services at all).
>
> **"Deferred, with reason" is no longer "None identified."** The original did not survive R9.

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
alerts directly into Alertmanager's own ingestion API with zero extra configuration — meaning
**User Story 3 ships** (it is not left conditional; research.md R4 resolved the gate spec.md FR-007
set), reusing the existing Alertmanager pipeline exactly like Loki's ruler already does, with
**zero new Landfall-facing trigger code** — re-verified file by file during the senior design
review, not accepted by analogy. Grafana is also the first integration in *this observability
sequence* whose setup guide has a third-party credential UI to photograph at all (Prometheus,
Alertmanager and Loki are self-hosted and have none), so it carries a real Grafana-side
service-account-token-creation screenshot with the token value redacted **before the image file is
first written** — following the Coralogix page's own already-shipping precedent
(`create-key-reveal.jpg`), whose masking had to be applied retroactively in commit `2ff7ef9` and is
precisely the mistake this feature must not repeat.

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
  the same absence-based isolation every other container on this instance already uses, verified by
  direct absence in both `docker-compose.yml.tftpl` (only `caddy` declares `ports:`) and
  `Caddyfile.tftpl` (which mentions no observability service at all — research.md R12). Local dev's
  own Grafana publishes `3300:3000` **and enables anonymous Admin**; the AWS template must carry
  over neither (research.md R10).
- **This feature replaces the dev app instance.** Grafana's provisioning files need fetch lines in
  `user_data.sh.tftpl` as well as `redeploy_compose`, and that file sits inside
  `user_data_replace_on_change = true` (research.md R9). Disruptive, not destructive — the
  2026-08-21 RDS/ElastiCache cutover moved Postgres and Redis off this box, and Caddy's TLS cache
  lives on a separate EBS volume that survives replacement. The quickstart's AWS section plans for
  this rather than checking that it does not happen.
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
- **Principle IV (Event-Sourced Truth & Auditability)** — PASS. Grafana's Unified Alerting only ever
  *opens* an incident through the existing shared trigger pipeline (via Alertmanager, unchanged),
  which already produces the timeline event + provenance. No new audit mechanism needed. *(The
  original "If User Story 3 ships" hedge is removed — research.md R4 resolved it; it ships.)*
- **Principle V (Human-in-the-Loop)** — PASS. This feature performs no remediation — read-only
  datasource-proxy access plus raising a trigger, which is read/observe/notify, not a
  state-changing action requiring an approval gate.
- **Principle VI (Monorepo & NestJS)** — PASS. All application code lands inside the existing
  monorepo's established libs (`libs/signals`, `libs/integrations`), no new service/repo.
- **Principle VII (SDD, Test-Backed)** — PASS. spec.md's FRs are testable; this plan carries
  concrete test-file placements (Technical Context above); contracts/ are written before
  implementation, matching every prior feature's own precedent.
- **Integration requirements (v1.2.0/v1.4.0), all parts**:
  1. **Docs page** — spec.md FR-005. `apps/docs/src/pages/integrations/Grafana.tsx` (new, four
     wiring points: the page itself, a `nav.ts` entry, an `App.tsx` route, a `DocsIndex.tsx` card —
     all four confirmed against Loki's own presence in each), with real screenshots captured during
     `quickstart.md`'s live-execution pass — including the first third-party credential-creation
     screenshot *in this observability sequence* (the service-account-token screen), with the token
     value redacted before the image file is ever saved (research.md R8, which corrects the
     "first in the docs site" overclaim: Coralogix/PagerDuty/Datadog/GitHub already ship such
     screenshots, and Coralogix's masking is the precedent to follow). Images land as
     `apps/docs/public/images/grafana/*.jpg`. No placeholder state committed at any point.
  2. **Dynamic agent access** — spec.md FR-002. The established chain: `ConfigStore` →
     `SOURCE_TO_INTEGRATION` → `TenantCredentialResolver.buildRegistry()` → `createPluginRegistry()`,
     plus an `IntegrationAdapter` so a connection can exist at all — six wiring points total,
     enumerated in `contracts/grafana-signal-plugin.md`. "Zero agent-side special-casing" holds
     structurally (`opening-context.ts` grants a `grafana/query` scope slot per configured source
     with no per-provider code) — the same structural guarantee already verified for Prometheus and
     Loki.
  3. **Incident triggering** — spec.md FR-007/FR-007a/FR-007b. Reuses the existing pipeline
     completely: zero new controller/guard/service/migration files, because Grafana's Unified
     Alerting is itself a caller into the already-existing Alertmanager's ingestion API, not a new
     caller into Landfall (research.md R4, contracts/grafana-alertmanager-triggering.md) —
     re-verified file by file by the senior design review, which also added FR-007b (the alert
     rule's title must not collide with an existing Prometheus/Loki rule name, or the Grafana
     alert permanently attaches to the other engine's incident instead of opening its own).
     Constitution item 3's
     "own subsection under the docs site's Triggering integrations section" is satisfied by a
     short, non-forking addition to the existing
     `apps/docs/src/pages/triggering/Alertmanager.tsx` — appropriate because the delivering system
     genuinely is unchanged, not a shortcut around the requirement.
  4. **Architecture page** — spec.md FR-006, updating `apps/docs/src/pages/architecture/Integrations.tsx`.
     Same page every prior feature in this sequence updated, extended again rather than forked.
  5. **Local runnability** — spec.md **FR-011**, added by the senior design review. The Loki plan
     leaned on "spec.md's implicit local-dev requirement"; the constitution asks for an explicit FR,
     so this feature carries one rather than inheriting the shortcut. Grafana already runs behind the existing
     `observability` compose profile with `admin`/`admin` and no third-party credential — a real
     local instance rather than a mock, which satisfies item 5 more strongly than a replay fixture
     would. **Corrected by the senior design review**: this is not free as the plan first assumed.
     `deploy/docker/docker-compose.yml`'s existing Grafana block mounts only
     `provisioning/datasources` and `provisioning/dashboards` — **not** `provisioning/alerting` —
     so User Story 3 is *not* locally exercisable until that mount is added (research.md R10). That
     file is now in Project Structure below as a required edit.
- **Mandatory senior design review (v1.3.0)**: **DONE, 2026-08-22**, before `/speckit-tasks` — see
  the revision note at the top of this file and research.md's. Nine findings; six changed the work.
  All are applied in place here, in research.md, data-model.md, both contracts, quickstart.md and
  spec.md; none was deferred to implementation.

**Result**: No Complexity Tracking entries needed — every principle either passes cleanly or
carries an already-precedented, non-novel exception (Grafana's own config-store statefulness,
matching Prometheus's/Loki's/RDS's/ElastiCache's own single-instance posture). Like the Loki
feature before it, this feature is architecturally lighter on the trigger side than the original
OTel Collector feature that built the Alertmanager pipeline from scratch: no new persisted state,
no new authenticated endpoint.

## Deferred, with reason

*(Corrected by the senior design review — the original "None identified" did not survive R9.)* The
two biggest unknowns going in (does `/api/ds/query` actually let an agent reach arbitrary
Grafana-configured datasources, and does Grafana's "Alertmanager" contact point actually reuse the
existing Alertmanager rather than needing new Landfall code) were both resolved with a **live** test
against real throwaway containers during Phase 0 research (research.md R1/R4), not deferred. Four
items genuinely have no clean resolution inside this feature's scope and are recorded here rather
than glossed over:

- **The SSM boot-path refactor, deferred for the third consecutive time (research.md R9).**
  `user_data.sh.tftpl` fetches each `/landfall-compose/${environment}/*` parameter by explicit
  name, and it sits inside `user_data_replace_on_change = true`, so this feature — like the OTel
  Collector and Loki features before it — forces a full dev app-instance replacement. Replacing the
  name-by-name list with a single `aws ssm get-parameters-by-path /landfall-compose/${environment}/`
  loop would make every *future* config-file addition replacement-free. The Loki plan deferred it
  with the note that it was "recorded here so the third feature to hit this cost has the argument
  already written"; this is that third feature, and the argument is now stronger (four to seven more
  fetch lines land here). Still deferred, for the same reason Loki gave and one more: it is a change
  to the boot path of the only dev instance, and bundling a boot-path refactor into an apply that
  *already* replaces the instance doubles the blast radius of a bad apply. **The cost has genuinely
  fallen since Loki deferred it**, though — `envs/dev/main.tf:569-570`'s RDS/ElastiCache cutover
  means a replacement no longer takes the dev database or cache with it, and
  `aws_ebs_volume.caddy_data` already survives replacement. A fourth feature in this position should
  treat "do the refactor first, as its own change" as the default rather than the exception.
- **Deferring only the `user_data` half — explicitly considered and REJECTED, recorded so it is
  not re-proposed (research.md R9).** `render-env.sh.tftpl`'s own header blesses the pattern of
  landing a value in the redeploy path first and the `user_data` copy later, "timed to a
  replacement that's happening anyway." It does not work for *these* files. The interim state is
  not merely incomplete: on the next replacement Docker creates directories at the missing
  bind-mount paths, Grafana starts with no datasources and no alerting while reporting `Up`, and the
  following `redeploy_compose` then dies on `… > grafana-datasources.yaml` against a directory —
  under `set -e`, aborting every unrelated config refresh with it. Worse than the status quo, not
  partially better. Both halves land together.
- **Data Frame response shape is passed to the agent uninterpreted (research.md R1).**
  `queryDatasource` returns Grafana's own Data Frame JSON verbatim, structurally unlike every other
  plugin in `libs/signals/src/plugins/`, all of which pass through the underlying provider's native
  shape. The mitigation is documentation only — the operation descriptor's `description` says so,
  and that text reaches the agent verbatim via `live-data.ts`. No FR requires normalizing it, and
  building a Data-Frame-to-native translator would be exactly the cross-provider normalization the
  RAW-passthrough contract exists to forbid. Named explicitly rather than left as an unstated
  assumption: if a future investigation shows the agent reliably mis-parses Data Frames, that is a
  prompt/description problem to fix there, not a reason to reopen the plugin contract.
- **No de-duplication between a Grafana-proxied query and a direct Prometheus/Loki connection**
  (spec.md's own edge case, previously unanswered by this plan). An organization with both
  connected can reach the same underlying series two ways, and the agent may cite both as if they
  were independent corroboration. This mirrors the existing Datadog-vs-direct-Prometheus overlap
  and no FR requires closing it; recorded so a future feature on evidence-independence starts from
  this as a known condition rather than rediscovering it.

The real-instance RAM measurement (research.md R6) is explicitly *not* claimed as settled from the
local ballpark alone — Phase 2's own implementation task re-confirms it live, the same discipline
the Loki feature applied to its own RAM claim, and with the added caveat R6's review note records:
the inherited 150-440Mi headroom figure predates or coincides with the RDS/ElastiCache cutover, so
the live number is genuinely unknown rather than merely unconfirmed.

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
    # ALSO must not carry over: local dev's GF_AUTH_ANONYMOUS_ENABLED=true /
    # GF_AUTH_ANONYMOUS_ORG_ROLE=Admin pair (research.md R10) — anonymous admin would negate the
    # Viewer-token read-only posture entirely, with isolation-by-absence the only thing left
    # standing between it and the rest of the compose network.
    # Admin credentials via `environment: { GF_SECURITY_ADMIN_PASSWORD: $${GRAFANA_ADMIN_PASSWORD} }`
    # — compose interpolation from /opt/landfall/.env, the same shape postgres already uses for
    # $${POSTGRES_PASSWORD}. NOT `env_file: [.env]` (research.md R11), which would inject every
    # Landfall secret into a third-party container. Add a `grafana-data:` named volume, and the
    # per-service awslogs `logging:` block with the *logopts anchor.
    # Size: fits — the dev render is 4,612 of 8,192 SSM chars, 3,580 free (research.md R12).
deploy/aws/modules/app_instance/templates/
  grafana-datasources.yaml.tftpl   # NEW — Prometheus + Loki only (research.md R7 — no Tempo in AWS)
  grafana-alerting.yaml.tftpl      # NEW — contactPoints: + policies: + groups: in ONE file
                                   # (research.md R12's recommended consolidation: Grafana's
                                   # alerting provisioning accepts all three keys in one file, and
                                   # each extra file costs an SSM parameter + 2 fetch lines + a
                                   # trigger + a depends_on). Splitting into three separate files
                                   # is acceptable but must carry that cost knowingly.
                                   # The worked-example rule's TITLE must be distinct from
                                   # prometheus-rules.yml.tftpl's — GrafanaCoreApiElevatedErrorRate,
                                   # NOT CoreApiElevatedErrorRate (research.md R4: Alertmanager
                                   # groups on alertname, and the incident dedup has no open/closed
                                   # predicate, so a name collision attaches forever).
                                   # service:/severity: labels set explicitly (research.md R4).
deploy/aws/modules/app_instance/main.tf
    # NEW: one aws_ssm_parameter per config file above, following the exact pattern every prior
    # feature in this sequence established — a `*_rendered` local, the resource, an entry in
    # null_resource.redeploy_compose's depends_on, a fetch line in redeploy_commands, and a
    # sha256 trigger per file.
deploy/aws/modules/app_instance/templates/user_data.sh.tftpl
    # UPDATED — CORRECTED BY THE SENIOR DESIGN REVIEW (research.md R9). The plan originally
    # claimed this file needed no change. It does: all four existing OTel/Prometheus/Alertmanager
    # config files (and Loki's three) are fetched HERE as well as in redeploy_compose. Omitting
    # these leaves a silent first-boot gap (Docker creates directories at the bind paths; Grafana
    # comes up `Up` with no datasources and no alerting) AND aborts every later redeploy under
    # `set -e`. This file sits inside user_data_replace_on_change = true, so this apply REPLACES
    # the dev app instance — disruptive but no longer destructive since the 2026-08-21
    # RDS/ElastiCache cutover (envs/dev/main.tf:569-570) moved Postgres and Redis off this box.
deploy/aws/envs/dev/main.tf
    # UPDATED — TWO entries in module.logging, not one (research.md R9):
    #   services:       add "grafana" — awslogs-create-group: "false" means a container whose log
    #                   group doesn't already exist as a Terraform-managed group NEVER STARTS.
    #   retention_days: add grafana = 3 — matching every other observability container; the 7-day
    #                   default runs against a live 34 MB/day ingest alarm (issue #1099).
    # UPDATED — module.secrets gains the Grafana admin password parameter (research.md R11). No new
    # fetch line is needed anywhere: /landfall/${environment}/* is read with a recursive wildcard by
    # both render-env.sh.tftpl and user_data.sh.tftpl, and module.secrets.parameter_versions already
    # feeds env_config_version, which re-triggers redeploy_compose on its own.

# ---- Local dev (already running — wire it up, don't stand it up again) ----
deploy/docker/docker-compose.yml
    # UPDATED — MISSING FROM THE ORIGINAL PLAN (research.md R10). The existing grafana service
    # mounts provisioning/datasources and provisioning/dashboards only; add a
    # provisioning/alerting mount, or the three files below are written and never read and
    # constitution item 5 (local runnability) is unmet for User Story 3.
deploy/observability/grafana/provisioning/datasources/datasources.yaml
    # Already has Prometheus/Tempo/Loki — no change needed for local dev specifically (Tempo IS
    # real locally, unlike AWS). Verified against the real file.
deploy/observability/grafana/provisioning/alerting/
  contactpoints.yaml              # NEW — local-dev mirror of the AWS contact point
  policies.yaml                   # NEW — note a provisioned root policy REPLACES Grafana's own
                                  # default; keep grafana_folder + alertname in group_by unless
                                  # there is a stated reason not to
  rules.yaml                      # NEW — same worked-example rule, same distinct title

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
apps/docs/public/images/grafana/                      # NEW directory — the real .jpg screenshots
                                                       # (research.md R8's conventions), including
                                                       # the token-creation shot REDACTED BEFORE
                                                       # the file is first written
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

**Structure Decision (corrected)**: No new app/service — this extends `libs/signals`, `libs/integrations`,
`apps/core-api/src/signals`, `apps/core-api/src/integrations`, `apps/docs`, and the existing
`deploy/aws` Terraform + `deploy/observability` configs, following each area's own established
per-provider file shape. The precedent followed is Loki's own contract (the most recently added
signals source, same six-wiring-point shape, same "reuse the existing Alertmanager" triggering
decision) — and, deliberately, this feature matches Loki's own trigger-side simplicity: Loki needed
new Terraform config files for its ruler; Grafana's datasource + alerting provisioning are *also*
new Terraform config files, but the underlying insight (zero new Landfall application code) is
identical. **Corrected by the senior design review**: the trigger-side simplicity claim survives
unchanged, but the *infrastructure* side is not lighter than Loki's — this feature adds the same
per-file SSM plumbing in both delivery paths and forces the same dev instance replacement Loki did
(research.md R9), and it additionally touches `deploy/docker/docker-compose.yml` (R10) and
`envs/dev`'s `module.secrets` (R11), neither of which the original structure listed.

## Complexity Tracking

*No entries — see Constitution Check above; no principle violation requires justification. Like
the Loki feature before it, this feature is architecturally simpler than the original OTel
Collector + Alertmanager feature that built the trigger pipeline from scratch: no new persisted
state, no new authenticated endpoint, no new Prisma migration.*
