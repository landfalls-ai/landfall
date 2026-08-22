# Feature Specification: Self-Hosted Loki Log Aggregation

**Feature Branch**: `20260821-160438-loki`
**Created**: 2026-08-21
**Status**: Draft
**Input**: User description: "Self-hosted Grafana Loki for Landfall's own dev environment log aggregation. Deploy Loki as a container on the existing dev app instance (t4g.small), reachable only inside the VPC (no public exposure, no Caddy route), following the exact same self-hosted/VPC-internal-only pattern as the OTel Collector + Prometheus + Alertmanager feature (20260824-otel-collector). core-api's structured logs currently go nowhere durable/queryable beyond CloudWatch's own log group — Loki becomes a queryable, agent-reachable destination for them, likely via Promtail or the OTel Collector's own filelog/loki exporter (research to confirm which fits the existing Collector pipeline best). Per constitution v1.2.0's four-part integration requirement, this must ship with: (1) a docs-site setup page with real (not placeholder) screenshots from the outset, (2) Loki's logs reachable through the existing @landfall/signals dynamic catalog (get_signal_catalog/query_signals) so the investigator agent can query logs with zero agent-side special-casing, (3) an incident-triggering path reusing the existing multi-source trigger pipeline via Loki's own alerting (ruler) component if it can surface an alertable condition the way Prometheus/Alertmanager already does, (4) an update to the docs site's single shared 'Integrations Architecture' page. Per operator directive, any outbound alerting webhook (Loki's own ruler, if used) must call Landfall's real public API domain, never an internal VPC/EC2 shortcut. This is the third of the planned self-hosted observability sequence (OTel Collector+Prometheus+Alertmanager shipped in 20260824-otel-collector, then Loki, then Grafana wiring visualization over Prometheus+Loki). Must fit within the existing t4g.small's RAM headroom if at all possible (research.md from the prior feature measured ~490MB RSS for otel-collector+prometheus+alertmanager combined against the freed-up post-RDS/ElastiCache-cutover headroom); only stand up a second Free-Tier-eligible EC2 instance (t2.micro/t3.micro) if it genuinely doesn't fit."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An investigator's agent reads logs during an incident (Priority: P1)

During a live incident, the investigating agent (Beacon or a human's edge agent) needs to see
what core-api actually logged around the time something broke — not just the metrics that
already reached Prometheus, but the log lines themselves (a stack trace, a specific error
message, a request ID). Today that evidence exists only in CloudWatch, which the agent cannot
reach the same way it reaches every other connected source.

**Why this priority**: This is the entire reason to run Loki at all — a metric can show *that*
something broke, but the log line is frequently what shows *why*. Without this, standing up
Loki has no payoff for an investigation.

**Independent Test**: Connect Loki as a source, declare an incident, and confirm the
investigator agent's normal signal-catalog tool call returns real log lines from Loki for the
incident's time window — using the exact same dynamic mechanism it already uses for Prometheus,
Datadog, and Coralogix, with zero Loki-specific code in the agent itself.

**Acceptance Scenarios**:

1. **Given** Loki is running and receiving core-api's logs, **When** an organization connects it
   as a source (same as any other integration), **Then** it appears in the agent's queryable
   capability list for that organization's incidents.
2. **Given** a connected Loki source, **When** the investigator agent queries logs for an
   incident's affected time window, **Then** it receives matching log lines (or an empty,
   clearly-labeled result if there are none) without any Loki-specific code path in the agent.
3. **Given** Loki is unreachable or misconfigured, **When** the agent queries it, **Then** the
   agent receives a clear failure for that one source and continues investigating with whatever
   other sources are available — a broken log source never blocks the whole investigation.

---

### User Story 2 - An operator connects their own Loki as a data source (Priority: P2)

An organization that already runs Loki (self-hosted or otherwise) for their own log
aggregation wants Landfall's investigator to be able to query it during incidents, the same
way they'd connect Datadog, Coralogix, or Prometheus.

**Why this priority**: Extends the same read-access value to every Landfall customer who
already operates Loki, not just to Landfall's own dev-environment dogfooding. Depends on User
Story 1's underlying mechanism already existing.

**Independent Test**: An org admin adds a Loki base URL (and optional auth) under
Settings → Integrations, gets a successful test-connection result, and Loki shows as
Configured in the integrations list.

**Acceptance Scenarios**:

1. **Given** an admin on an organization, **When** they enter a reachable Loki base URL under
   Settings → Integrations and save, **Then** the connection is verified with a real read-only
   call before being stored, and the integration shows Configured.
2. **Given** an unreachable URL or bad credentials, **When** the admin tests the connection,
   **Then** the save is refused with a clear reason rather than silently stored as
   "configured but unverified."

---

### User Story 3 - A Loki alerting rule opens an incident automatically (Priority: P3)

A log pattern that indicates a real problem (a spike in error-level log lines, a specific
recurring exception) should be able to open a Landfall incident on its own, the same way a
Prometheus/Alertmanager rule already does — without a human having to notice the log spike
first.

**Why this priority**: Genuinely valuable, and — per planning-phase research (see the feature's
`research.md` R6/R10) — Loki's own ruler talks to the already-running Alertmanager using the same
alerting API Prometheus uses, so this ships as part of this feature rather than being deferred:
no new Landfall-facing endpoint is needed, only Loki-side ruler configuration. Still ranked P3
because User Stories 1 and 2 deliver the primary value (queryable logs) independent of this, and
because it is additive on top of the existing, already-proven Alertmanager trigger path rather
than a new one.

**Independent Test**: A log-based alerting rule fires against real log volume, and a Landfall
incident opens automatically, with no duplicate incident on a repeat firing of the same rule.

**Acceptance Scenarios**:

1. **Given** a Loki alerting rule configured to fire on a log-volume or log-pattern condition,
   **When** the condition is met, **Then** a Landfall incident opens automatically. Its provenance
   badge reads **Alertmanager** — the same delivering system already shown for a Prometheus-rule-
   sourced incident today, since Loki's ruler notifies through that same, unchanged Alertmanager
   rather than calling Landfall directly (research.md R6). The rule's own `service`/`job` label and
   summary — not a separate provenance value — are what distinguish "this came from a log pattern"
   from "this came from a metric threshold."
2. **Given** an already-open incident from a still-firing rule, **When** the rule re-notifies,
   **Then** it attaches to the existing incident rather than opening a duplicate.
3. **Given** the outbound alert delivery is Loki's own ruler component, **When** it calls
   Landfall, **Then** it calls Landfall's real public API domain — never an internal VPC/EC2
   address — consistent with every other alerting integration in this sequence.

### Edge Cases

- What happens when Loki's storage fills the instance's disk (logs are naturally
  higher-volume than metrics)? Retention must be bounded from day one, not left to grow
  unbounded the way an afterthought would.
- How does the system behave if the log-shipping pipeline (Promtail or the Collector's own
  exporter) falls behind or drops logs under load — does the investigator agent get a
  misleadingly "clean" empty result, or a visible signal that ingestion is behind?
- What happens when a query asks for a time range Loki never had ingested any logs for (e.g.
  before Loki was stood up)? Should return an empty, clearly-labeled result, not an error.
- What happens when the same log line would match multiple stream labels/queries — does
  de-duplication in the agent's result set need to be considered?
- Promtail's own ingestion lag or backlog is not currently surfaced to the investigator agent or
  a human — a query against a time window Promtail hasn't caught up to yet looks identical to a
  window with genuinely no logs (recorded as a deliberate deferral in plan.md, not resolved by
  this feature).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST run a self-hosted Loki instance reachable only from other containers
  on the same host as core-api (no public port mapping, no reverse-proxy/Caddy route) —
  mirroring the VPC-internal-only posture of the Collector, Prometheus, and Alertmanager
  containers already running there.
- **FR-002**: System MUST ship a log-shipping path that gets core-api's structured logs into
  Loki continuously, without requiring any change to how core-api itself logs today.
- **FR-003**: System MUST bound Loki's on-disk retention to a fixed period appropriate to the
  host's available disk, so log volume cannot silently exhaust the instance's storage.
- **FR-004**: System MUST expose Loki's logs to the investigator agent through the existing
  `@landfall/signals` dynamic-discovery mechanism (`get_signal_catalog` / `query_signals`) —
  zero Loki-specific special-casing in the agent itself, the same contract every other source
  (Datadog, Coralogix, Prometheus) already satisfies.
- **FR-005**: System MUST let an organization admin connect their own separately-run Loki
  instance as a data source under Settings → Integrations, with the same base-URL-plus-optional
  -auth shape as the existing Prometheus integration, and a real test-connection check before
  the configuration is saved.
- **FR-006**: System MUST ship a public docs-site setup page for this integration, with real
  screenshots of the actual connection flow captured against a real running environment — not
  placeholder images — from the first version of the page.
- **FR-007**: System MUST update the docs site's single shared "Integrations Architecture" page
  to describe Loki's place in the pipeline, rather than forking a second architecture
  description.
- **FR-008**: System MUST reuse the existing multi-source trigger pipeline to open an incident
  from a Loki-surfaced alerting condition (User Story 3) — confirmed during planning (research.md
  R6/R10) to be a genuine, clean fit: Loki's own ruler notifies through the already-running
  Alertmanager using the same alerting API Prometheus uses, requiring zero new Landfall-facing
  trigger code.
- **FR-008a**: Any outbound alerting call this feature adds MUST target Landfall's real,
  externally resolvable public API domain — never an internal VPC IP, EC2-internal hostname, or
  localhost/compose-network shortcut. Inherited automatically here rather than newly verified: the
  only outbound call is Alertmanager's own, already-verified call, unchanged by this feature
  (research.md R6) — Loki's ruler talks only to the already-running Alertmanager container.
- **FR-009**: System MUST NOT regress the existing OTel Collector, Prometheus, or Alertmanager
  containers already running on the same instance — Loki is additive.
- **FR-010**: System MUST document, in this feature's own research, the actual RAM/disk
  footprint measured live for Loki (plus its log-shipping component) on the target instance,
  and only provision a second Free-Tier-eligible EC2 instance if that measurement shows it does
  not fit alongside the existing containers.

### Key Entities

- **Loki instance**: The self-hosted log-aggregation server; holds ingested log streams,
  queryable by label and full-text/LogQL search, with a bounded retention window.
- **Log-shipping pipeline**: Promtail, using Docker Engine API service discovery — confirmed live
  (research.md R1/R2) to be the mechanism that works against core-api's `awslogs`-driven
  container without any change to its logging driver; the OTel Collector's own filelog exporter
  was considered and rejected (no log file exists to tail under that driver).
- **Loki source connection**: A per-organization configured connection (base URL + optional
  tenant id + optional auth) letting the investigator agent query a Loki instance — Landfall's
  own dev instance or a customer's separately-run one — the same shape as the existing Prometheus
  source connection, plus an optional tenant id most real-world Loki deployments require
  (research.md R11).
- **Loki-triggered incident**: An incident opened from a Loki alerting/ruler notification via the
  already-running Alertmanager — its provenance reads **Alertmanager**, identical to a
  Prometheus-rule-sourced incident today, since Alertmanager is the actual delivering system in
  both cases (research.md R6). Follows the same attach/dedup contract as the existing
  Alertmanager-triggered incidents, because it IS one.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: During a live incident, an investigator (human or agent) can retrieve real
  core-api log lines for the incident's time window without leaving Landfall or consulting
  CloudWatch directly.
- **SC-002**: An organization admin can connect a Loki instance as a data source in under two
  minutes, with a clear pass/fail signal before it's saved.
- **SC-003**: Landfall's own dev-environment Loki deployment adds no more than a small,
  documented increment to the existing self-hosted observability stack's monthly cost (target:
  low single-digit dollars/month, consistent with the rest of this sequence), confirmed against
  the remaining annual AWS budget before implementation.
- **SC-004**: A real log-pattern condition can be demonstrated live to open exactly one incident
  via the existing Alertmanager path, with no duplicate on a repeat firing of the same condition.
- **SC-005**: The docs site's Loki setup page and the shared Integrations Architecture page are
  both live and accurate at the time this feature is marked done, with real (non-placeholder)
  screenshots.

## Assumptions

- Loki runs as an additional Docker Compose service on the same dev app instance as the
  existing OTel Collector/Prometheus/Alertmanager containers, behind the same `observability`
  compose profile — confirmed live during planning to fit (research.md R3), so the
  second-EC2-instance escape hatch (FR-010) is not exercised.
- The log-shipping mechanism is Promtail (research.md R1/R2, live-confirmed), not the OTel
  Collector's own filelog/loki exporter.
- User Story 3 ships as part of this feature (research.md R6/R10 resolved the fit question during
  planning) — not gated on a later decision.
- Rolling out this feature's AWS changes forces a dev app instance replacement (`user_data.sh.tftpl`
  is inside `user_data_replace_on_change = true`), not a targeted, zero-downtime redeploy —
  recorded in plan.md's Project Structure and quickstart.md, with the volumes lost/kept enumerated
  there (research.md R9).
- "Reachable only inside the VPC" is achieved the same way as the existing Collector/Prometheus
  containers: no `ports:` mapping and no Caddy route, not a dedicated security group, since all
  containers on this instance already share one host security group.
- Retention period, exact disk allocation, and precise resource limits are implementation
  details for the plan, not spec-level decisions — this spec only requires that some bound
  exists (FR-003).
