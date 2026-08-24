# Feature Specification: Self-Hosted Grafana Integration

**Feature Branch**: `20260822-124217-grafana`
**Created**: 2026-08-22
**Status**: Draft
**Input**: User description: "Self-hosted Grafana as a customer-facing Landfall integration: (1) an agent-queryable data source via Grafana's own datasource-proxy API (/api/ds/query), letting the investigator agent query through a customer's Grafana to whatever datasources it has configured (Prometheus, Loki, Tempo, or anything else Landfall has no native plugin for) using a Grafana API key / service account token — genuinely new capability beyond directly connecting Prometheus/Loki, since a customer's Grafana often aggregates datasources Landfall doesn't have a dedicated adapter for; (2) an incident-triggering path via Grafana's own Unified Alerting engine, configured with an Alertmanager-type contact point pointing at the same already-running self-hosted Alertmanager from the OTel Collector/Prometheus/Alertmanager and Loki features — zero new Landfall-facing trigger code, following the exact same reuse pattern Loki's ruler already established. This is the fourth and final feature in the self-hosted observability sequence (OTel Collector+Prometheus+Alertmanager, then Loki, now Grafana) — self-hosted for cost, same VPC-internal-only posture (no port mapping, no Caddy route), same constitution v1.2.0 four-part integration requirement (docs with real screenshots including the API key creation flow with the key value masked, dynamic agent access, incident-triggering, shared architecture page update). A local-dev-only Grafana container already exists (deploy/docker/docker-compose.yml, observability profile, Prometheus+Tempo+Loki datasources already provisioned) but has never been deployed to AWS or exposed as a documented, agent-reachable, or trigger-capable Landfall integration — this feature does all three for the first time."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An investigator's agent queries through Grafana to any of its datasources (Priority: P1)

During a live incident, the investigating agent needs telemetry that lives in a system Landfall
has no dedicated plugin for, but which the organization has already wired into their own Grafana
(Tempo traces, an internal database, a niche time-series store). Today the agent can only reach
Prometheus and Loki directly, one plugin per source — Grafana itself is invisible to it, even
though the organization's Grafana may already aggregate far more than those two.

**Why this priority**: This is the entire reason to connect Grafana at all — a Grafana connection
that added nothing beyond what direct Prometheus/Loki connections already give would not be worth
building. The value is specifically in reaching datasources Landfall has no native adapter for.

**Independent Test**: Connect a Grafana instance as a source, declare an incident, and confirm the
investigator agent's normal signal-catalog tool call can list Grafana's configured datasources and
query through at least one of them (a real Prometheus datasource proxied through Grafana, at
minimum), using the exact same dynamic mechanism it already uses for every other source.

**Acceptance Scenarios**:

1. **Given** Grafana is running with at least one configured datasource, **When** an organization
   connects it as a source (same as any other integration), **Then** it appears in the agent's
   queryable capability list for that organization's incidents.
2. **Given** a connected Grafana source, **When** the investigator agent asks it to list its
   configured datasources, **Then** it receives the real datasource list (name, type, UID) —
   discovery before querying, the same pattern every other source's discovery operation follows.
3. **Given** a connected Grafana source and a known datasource UID, **When** the investigator agent
   queries through it, **Then** it receives that datasource's real query response, proxied by
   Grafana exactly as if a human had run the same query in Grafana's own Explore view.
4. **Given** Grafana is unreachable or misconfigured, **When** the agent queries it, **Then** the
   agent receives a clear failure for that one source and continues investigating with whatever
   other sources are available.

---

### User Story 2 - An operator connects their own Grafana as a data source (Priority: P2)

An organization that already runs Grafana (self-hosted or Grafana Cloud) wants Landfall's
investigator to be able to query through it during incidents, the same way they'd connect
Prometheus, Loki, Datadog, or Coralogix.

**Why this priority**: Extends the same value to every Landfall customer who already operates
Grafana, not just Landfall's own dev-environment dogfooding. Depends on User Story 1's underlying
mechanism already existing.

**Independent Test**: An org admin creates a Grafana service-account token (Grafana's own
API-key-equivalent mechanism), adds it plus a base URL under Settings → Integrations, gets a
successful test-connection result, and Grafana shows Configured.

**Acceptance Scenarios**:

1. **Given** an admin has created a Grafana service-account token with viewer-level (read-only)
   permissions, **When** they enter it plus the Grafana base URL under Settings → Integrations and
   save, **Then** the connection is verified with a real read-only call before being stored, and
   the integration shows Configured.
2. **Given** an unreachable URL or an invalid/revoked token, **When** the admin tests the
   connection, **Then** the save is refused with a clear reason rather than silently stored as
   "configured but unverified."
3. **Given** a token with write permissions was mistakenly used, **When** Landfall ever calls
   Grafana, **Then** only read-only query/discovery endpoints are ever called — the connection's
   own behavior stays read-only regardless of what the supplied token could technically do.

---

### User Story 3 - A Grafana alert rule opens an incident automatically (Priority: P3)

An alerting condition defined in Grafana's own Unified Alerting (not a Prometheus rule_file, not a
Loki ruler rule — an alert rule an operator authored directly in Grafana's UI, potentially against
a datasource Landfall itself cannot reach) should be able to open a Landfall incident on its own.

**Why this priority**: Genuinely valuable — it extends incident-triggering to any datasource an
operator has wired into Grafana's own alerting, not just Prometheus/Loki. Ranked below User
Stories 1-2 because those deliver the primary value (broadened read access) independent of this,
and because — per the established pattern from the Loki feature — this should reuse the existing
Alertmanager pipeline rather than add new trigger code, which needed confirming during planning
research before being taken for granted. **That confirmation happened** (research.md R4, live, then
re-verified file by file in the senior design review): this story ships unconditionally, with zero
new Landfall-facing trigger code.

**Independent Test**: A Grafana alert rule fires against a real condition, and a Landfall incident
opens automatically, with no duplicate incident on a repeat firing of the same rule.

**Acceptance Scenarios**:

1. **Given** a Grafana alert rule configured to notify via a contact point pointing at Alertmanager,
   **When** the rule's condition is met, **Then** a Landfall incident opens automatically.
2. **Given** an already-open incident from a still-firing rule, **When** Grafana re-notifies,
   **Then** it attaches to the existing incident rather than opening a duplicate.
3. **Given** the outbound alert delivery path, **When** it ultimately reaches Landfall, **Then** it
   calls Landfall's real public API domain — never an internal VPC/EC2 shortcut — consistent with
   every other alerting integration in this sequence.

### Edge Cases

- What happens when a query proxied through Grafana targets a datasource Grafana itself cannot
  reach (misconfigured on Grafana's own side)? The agent should see Grafana's own real error, not
  a misleadingly generic Landfall-side failure.
- What happens when an organization's Grafana has dozens of datasources, most irrelevant to any
  incident? Discovery must let the agent narrow down to the relevant one(s) rather than forcing it
  to guess a UID blind.
- What happens when the supplied service-account token's permissions are narrower than viewer
  (e.g. scoped to one folder/datasource only)? Some discovery/query calls may legitimately fail —
  this should surface as a clear per-call failure, not a total connection failure at save time.
- What happens when Grafana's own Unified Alerting is not enabled or not configured with any
  contact point pointing at Alertmanager? User Story 3 simply never fires — this must not be
  confused with a broken integration; Stories 1-2 remain fully functional either way.
- What happens when the same underlying condition is reachable both via a direct Prometheus/Loki
  connection AND via a Grafana-proxied query to that same Prometheus/Loki? No de-duplication
  across sources is expected — this mirrors how Datadog and a direct Prometheus connection can
  already overlap today.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST run a self-hosted Grafana instance reachable only from other containers
  on the same host as core-api (no public port mapping, no reverse-proxy/Caddy route) — the same
  VPC-internal-only posture as the Collector, Prometheus, Alertmanager, and Loki containers already
  running there.
- **FR-002**: System MUST expose Grafana's proxied datasources to the investigator agent through
  the existing `@landfall/signals` dynamic-discovery mechanism — zero Grafana-specific
  special-casing in the agent itself, the same contract every other source already satisfies.
- **FR-003**: System MUST let an organization admin connect their own separately-run Grafana
  instance as a data source under Settings → Integrations, authenticated with a Grafana service
  account token (`Viewer` role — the mechanism was left open by this spec and resolved to this by
  research.md R1/R3), with a real test-connection check before the configuration is saved. That
  check MUST exercise the supplied token: `GET /api/datasources`, never `/api/health`, which
  answers `200` for a garbage token (research.md R2).
- **FR-004**: The connection MUST only ever call read-only Grafana endpoints (datasource listing,
  query proxying) — never an endpoint capable of creating, modifying, or deleting anything in the
  customer's Grafana, regardless of what the supplied token is technically permitted to do.
- **FR-005**: System MUST ship a public docs-site setup guide for this integration, with real
  screenshots of the actual connection flow — including the Grafana-side service-account-token
  creation step — captured against a real running environment, with the token value itself masked
  or redacted in any screenshot showing it. Placeholder images are not acceptable in any version
  of the page that ships.
- **FR-006**: System MUST update the docs site's single shared "Integrations Architecture" page to
  describe Grafana's place in the pipeline, rather than forking a second architecture description.
- **FR-007**: System MUST reuse the existing multi-source trigger pipeline to open an incident
  from a Grafana alert rule (User Story 3). *(Originally `SHOULD`, gated on that mechanism being a
  genuine fit for Grafana's own Unified Alerting. **The gate is resolved**: research.md R4
  confirmed it live against a real `prom/alertmanager:v0.28.1`, and the senior design review
  re-verified the Landfall-side chain file by file. User Story 3 ships unconditionally, with zero
  new Landfall-facing trigger code — the deferral allowance is not exercised.)*
- **FR-007a**: Any outbound alerting call this feature adds MUST target Landfall's real,
  externally resolvable public API domain — never an internal VPC IP, EC2-internal hostname, or
  localhost/compose-network shortcut. This integration is customer-facing, and the dev
  environment's own configuration must reflect exactly what an external customer's setup would
  look like.
- **FR-007b**: A Grafana alert rule's title MUST NOT duplicate any existing Prometheus or Loki
  rule name. Alertmanager groups notifications by alert name, and Landfall attaches a repeat
  notification for the same group to the incident that group first opened — with no time bound — so
  a duplicated name would permanently file Grafana-sourced alerts onto another engine's incident
  instead of opening their own (research.md R4, added by the senior design review).
- **FR-008**: System MUST NOT regress the existing OTel Collector, Prometheus, Alertmanager, Loki,
  or Promtail containers already running on the same instance — Grafana is additive.
- **FR-009**: System MUST document, in this feature's own research, the actual RAM/disk footprint
  measured live for Grafana on the target instance, and only provision a second Free-Tier-eligible
  EC2 instance if that measurement shows it does not fit alongside the existing containers.
- **FR-010**: System MUST NOT expose or persist the raw service-account token anywhere a customer
  or Landfall operator can read it back after initial entry — the same secret-handling discipline
  already applied to Prometheus/Loki's bearer tokens and Alertmanager's webhook secret.
- **FR-011** *(added by the senior design review — constitution v1.4.0 integration requirement
  item 5, which the constitution requires be carried as an explicit FR rather than left implicit)*:
  Every user story in this spec MUST be exercisable **locally, offline, with no third-party
  credential**. Grafana already runs behind the `observability` compose profile with local
  `admin`/`admin`, so this is a real local instance rather than a mock or replay fixture — but the
  local compose service currently mounts only Grafana's `datasources` and `dashboards` provisioning
  directories, so a local `alerting` provisioning mount MUST be added or User Story 3 is not
  locally exercisable at all (research.md R10).

### Key Entities

- **Grafana instance**: The self-hosted (or customer's own, potentially Grafana Cloud) Grafana
  server; holds configured datasources and, optionally, Unified Alerting rules with contact
  points.
- **Grafana service account token**: A scoped, revocable credential Grafana itself issues (via its
  own UI or API), used by Landfall to authenticate proxied datasource queries — read-only in
  practice regardless of the token's own theoretical permissions (FR-004).
- **Grafana source connection**: A per-organization configured connection (base URL + service
  account token) letting the investigator agent discover and query Grafana's configured
  datasources — Landfall's own dev instance or a customer's separately-run one.
- **Proxied datasource query**: A read operation that reaches, through Grafana, whichever
  underlying datasource (Prometheus, Loki, Tempo, or otherwise) a given UID identifies — Grafana's
  own query-proxy mechanism, not a new query language Landfall itself has to understand.
- **Grafana-triggered incident**: An incident opened from a Grafana Unified Alerting notification.
  *(The original "if User Story 3 ships" hedge is resolved — it ships.)* Provenance was confirmed
  during planning research rather than assumed: it reads **"Alertmanager"**, not "Grafana", for the
  same reason a Loki-rule-sourced incident already reads "Alertmanager" — Alertmanager is the
  actual authenticated caller of Landfall's webhook in every case. What distinguishes a
  Grafana-authored rule is its own `service`/`summary`/title, not a separate provenance value.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: During a live incident, an investigator (human or agent) can discover and query a
  datasource proxied through Grafana that Landfall has no native plugin for, without leaving
  Landfall.
- **SC-002**: An organization admin can connect a Grafana instance as a data source in under three
  minutes, including creating the service account token on Grafana's own side, with a clear
  pass/fail signal before the connection is saved.
- **SC-003**: Landfall's own dev-environment Grafana deployment adds no more than a small,
  documented increment to the existing self-hosted observability stack's monthly cost (target: low
  single-digit dollars/month, consistent with the rest of this sequence).
- **SC-004**: A real Grafana alert rule can be demonstrated live to open exactly one **new**
  incident (outcome `opened`, not `attached`), with no duplicate on a repeat firing of the same
  condition. *(The "if User Story 3 ships" condition is resolved — it ships. The `opened`-not-
  `attached` distinction was added by the senior design review: an `attached` first firing means an
  FR-007b title collision, not a working dedup.)*
- **SC-005**: The docs site's Grafana setup page and the shared Integrations Architecture page are
  both live and accurate at the time this feature is marked done, with real (non-placeholder)
  screenshots — including the token-creation step, token value masked.

## Assumptions

- Grafana runs as an additional Docker Compose service on the same dev app instance as the
  existing OTel Collector/Prometheus/Alertmanager/Loki/Promtail containers, behind the same
  `observability` compose profile, unless live measurement during planning shows it doesn't fit —
  consistent with every prior feature in this sequence.
- ~~The exact Grafana authentication mechanism (service account token vs. legacy API key) is a
  research question for planning~~ — **resolved**: a **service account token** with the `Viewer`
  role, sent as `Authorization: Bearer <token>`. Verified live on `grafana/grafana:11.4.0`
  (research.md R1/R3), including that Grafana itself rejects writes at that role with a real 403 —
  so FR-004's read-only guarantee is defense-in-depth, not Landfall's self-restraint alone.
- ~~Whether Grafana's own Unified Alerting is used for incident-triggering (User Story 3) is
  resolved during planning research~~ — **resolved**: it is, via Grafana's own
  `prometheus-alertmanager` contact point pointed at the already-running Alertmanager. The Loki
  feature's precedent held; it was confirmed live (research.md R4), not assumed.
- **Grafana provisioning config is delivered on both the redeploy path and the first-boot path**,
  like every other config file in this stack — which means this feature replaces the dev app
  instance (research.md R9). Recorded here because the plan originally assumed the opposite.
- "Reachable only inside the VPC" is achieved the same way as every other container on this
  instance: no `ports:` mapping and no Caddy route, not a dedicated security group.
- This deployment's own local Grafana container (already provisioned with Prometheus/Tempo/Loki
  datasources) is the starting point for the AWS-deployed version, adjusted for the fact that no
  Tempo runs in AWS (no trace store exists there today, per the OTel Collector feature's own
  finding) — Grafana's AWS datasource list is therefore Prometheus and Loki only, unless this
  changes in a future feature.
