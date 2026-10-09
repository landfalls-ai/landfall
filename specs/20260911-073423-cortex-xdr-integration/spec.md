# Feature Specification: Palo Alto Cortex XDR integration

**Feature Branch**: `641-cortex-xdr`
**Created**: 2026-09-11
**Status**: Planned — PR [#2218](https://github.com/landfalls-ai/landfall/pull/2218) open against
`dev`, not yet merged. <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update
this line to "Implemented (PR #2218)" once it merges; a spec left at Draft/Planned after shipping
is worse than no status at all, because it reads as unbuilt work. See specs/README.md. -->
**Input**: GitHub epic #641 "[Epic] Palo Alto Cortex XDR integration — connection, inbound
trigger, alerts read plugin", sub-issues #646 (connection adapter), #647 (inbound trigger),
#648 (alerts read plugin).

**Corrected framing (binding on this spec — see research.md Decision 1 for the docs citations
this rests on)**: the epic's title says "OAuth2", and issue #646 hedges with "OAuth2 client-
credentials... or key-id + key". Neither is what Cortex XDR's real public API does. Cortex
XDR authenticates every API call with a static **API Key + API Key ID pair** sent as two request
headers (`Authorization: <api_key>` and `x-xdr-auth-id: <key_id>`) against a tenant-specific
FQDN base URL — there is no token endpoint, no client-credentials grant, no bearer-token
refresh cycle. This spec builds against the real API-key model, not OAuth2. (Sibling epic
#639's own mapping-table file already anticipated this at the string level — `cortex-xdr` is
named in its "deliberately incomplete" comment — but that file makes no auth-model claim.)

## Clarifications

### Session 2026-09-11 (non-interactive — resolved from live source + vendor docs, no human available)

- Q: Is the epic's "OAuth2" framing correct, or does Cortex XDR use a different real auth
  model? → A: API Key + API Key ID pair (`Authorization: <api_key>` + `x-xdr-auth-id: <key_id>`
  headers, tenant FQDN base URL), Standard key type only for this pass — confirmed against
  Palo Alto's current Cortex XDR API docs (cortex-docs.paloaltonetworks.com: "Manage API keys",
  "Get started with Cortex XDR 5.x APIs"). No OAuth2 token endpoint or client-credentials grant
  exists in the real API. Advanced key type (nonce+timestamp hash) is real but deliberately
  deferred — see Assumptions.
- Q: Is the Assumptions section's recorded webhook field set (`incident_id`, `severity`,
  `status`, `creation_time`/`modification_time`, `alert_count`, `description`,
  `alert_sources`, optional `network_artifacts`/`file_artifacts`) an adequate basis to design
  the discriminator/mapping against, or does it need to block on a real captured payload
  first? → A: Adequate to design and implement against now; NOT fully closed. Palo Alto's own
  webhook-forwarding docs confirm the shape exists and is JSON but do not publish a versioned
  formal schema (unlike, say, Sentry's documented Integration Platform payload) — the field
  set here is corroborated by Palo Alto's own incident-schema field list surfaced through
  community-published references, consistent in shape with the real `get_incidents`/
  `get_incident_extra_data` API response fields. Treated as a plan-level owed live-verification
  item (capture one real delivery from the operator's tenant during implementation), the same
  class of debt this repo already tracks elsewhere (e.g. Buzz integration's T071/T072) — not a
  blocking clarification, since a wrong field-presence assumption degrades to "field absent,
  hint not derived" rather than a rejected payload (every mapped field is treated as optional
  in FR-009).
- Q: Does issue #648's scope of "alerts/incidents" resolve to exactly list/get alerts +
  list/get incidents + incident extra-data, or something narrower/broader? → A: Exactly those
  three operation families, matching GuardDuty's own three-operation shape
  (`libs/signals/src/plugins/guardduty/guardduty.plugin.ts`: discover → list → get). Cortex
  XDR's `incidents/get_incident_extra_data` is the direct analogue of GuardDuty's `getFindings`
  detail step — without it, an incident read is title/counts only, with no hosts/users/
  artifacts, which would fail US3's "full detection context" acceptance scenario. Confirmed
  functionally necessary, not scope creep.
- Q: Does the `category:'security'` addition require any change beyond the single map entry
  in `libs/contracts/src/incident-category.ts`? → A: No. Read directly from that file's own
  source (already fetched this session): `TRIGGER_SOURCE_CATEGORY_MAP` is
  `Partial<Record<TriggerSource, IncidentCategory>>`, and the file's own header comment states
  a newly-registered `TriggerSource`'s classification "requires exactly one new line here... no
  other file changes." `IncidentCategory`'s vocabulary (`'security' | 'infra' | 'app'`) already
  contains `security` from epic #639 — no new category value, no schema migration, no second
  file. FR-012 reflects this exactly.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect a Cortex XDR account (Priority: P1)

An org admin with a Palo Alto Cortex XDR tenant wants to connect it to Landfall so it becomes
a real, verified security-telemetry source — the same "Settings → Integrations" flow every
other provider (Sentry, Datadog, AWS) already uses, not a bespoke onboarding path.

**Why this priority**: Nothing else in this epic works without a stored, verified connection —
the inbound trigger's `category: security` suggestion and the read plugin's credentialed calls
both depend on it existing first.

**Independent Test**: An admin can open Settings → Integrations → Cortex XDR, enter an API key,
API key ID, and tenant FQDN, click "Test connection", and see a real pass (valid credentials)
or fail (invalid credentials, unreachable tenant) — independent of whether any trigger or read
plugin work has landed.

**Acceptance Scenarios**:

1. **Given** a Cortex XDR tenant with a Standard-type API key generated for a low-privilege
   role, **When** an admin enters the key, key ID, and FQDN and clicks "Test connection",
   **Then** Landfall makes one real, low-privilege Cortex XDR API call and shows "Connected".
2. **Given** an incorrect API key or key ID, **When** the admin tests the connection, **Then**
   Landfall shows a failed status with a reason distinguishing "credentials rejected" from
   "tenant/FQDN not reachable" wherever the API response makes that distinguishable.
3. **Given** a successfully verified connection, **When** the admin saves it, **Then** the API
   key is stored only via the existing secret-storage mechanism every other adapter uses —
   never in a plaintext database column — and the saved connection is listed as "Configured"
   alongside the org's other integrations.

---

### User Story 2 - A Cortex XDR alert opens or attaches an incident (Priority: P1)

A security engineer wants a real Cortex XDR alert or incident to open (or attach to) a Landfall
incident automatically, pre-classified as a security incident, the moment Cortex XDR's own
outbound webhook fires — so Cortex XDR is a genuine trigger source, not just a lookup during
an investigation someone else already started.

**Why this priority**: This is the epic's stated primary value ("a real trigger source"), and
depends only on User Story 1's connection existing conceptually (the trigger path itself does
not require a saved *connection* — it authenticates via its own per-organization HMAC webhook
secret (M4/M5 correction: `hmac-sha256` mode, the same dedicated auth mode PagerDuty/GitHub
already use — NOT the shared ingest token CloudWatch/Datadog/Sentry use) — but the read plugin
work in US3 does depend on US1).

**Independent Test**: POST a Cortex XDR-shaped incident-notification webhook body to
`POST /triggers`, signed with a valid `X-XDR-HMAC-SHA256` signature over the organization's
Cortex XDR webhook secret, and confirm an incident opens with fields mapped from the payload
and `category` suggested as `security` — independent of whether the connection adapter (US1)
or read plugin (US3) exist yet, exactly as PagerDuty/GitHub's HMAC-authenticated webhook paths
work standalone today.

**Acceptance Scenarios**:

1. **Given** a valid, correctly-signed (`X-XDR-HMAC-SHA256`) delivery, **When** a real Cortex
   XDR incident-notification webhook body (per research.md's confirmed field set: `incident_id`,
   `severity`, `status`, `creation_time`, `description`, `alert_count`, `alert_sources`) is
   POSTed to `POST /triggers`, **Then** an incident opens (or an existing one attaches, for a
   repeat delivery of the same `incident_id`) with title/severity/description mapped from those
   fields.
2. **Given** the incident just opened from a Cortex XDR trigger, **When** its category is
   computed, **Then** it is auto-suggested as `security` via the existing source→category
   mapping table, with the same human-override behavor every other category suggestion has
   (epic #639).
3. **Given** a payload that matches neither Cortex XDR's shape nor any other registered
   provider's shape, **When** it is POSTed to `POST /triggers`, **Then** the request is
   rejected 422 with no partial incident created.
4. **Given** every existing automated trigger source (CloudWatch, Datadog, Coralogix, Sentry,
   Grafana, the remote Source Protocol), **When** their existing webhook bodies are POSTed
   after this feature ships, **Then** they are detected and normalized exactly as before —
   adding Cortex XDR's detector must not change what any earlier detector accepts.

---

### User Story 3 - Read Cortex XDR alerts during an investigation (Priority: P2)

An investigator working a security-classified incident wants the diagnosis agent to pull
Cortex XDR alert/incident detail during the investigation — not just the one alert that
triggered the incident, but the surrounding detection context (other correlated alerts,
affected hosts/users, artifacts) — the same way GuardDuty/Security Hub findings are already
readable once an AWS connection exists.

**Why this priority**: Materially useful, but strictly downstream of a saved, verified
connection (US1); ranked below US2 because a webhook that opens an incident is the harder
platform capability (write-shaped ingest path, dedup, classification) versus a scoped read
extension against an existing plugin architecture.

**Independent Test**: With a connected Cortex XDR account, an investigation session can call
the existing signal-catalog / query-signals surface, discover the `cortex-xdr` source's
operations without any agent code change, and retrieve a time-windowed, severity-filterable
set of alerts/incidents in Cortex XDR's own raw JSON shape.

**Acceptance Scenarios**:

1. **Given** a connected Cortex XDR account, **When** the investigator agent calls
   `get_signal_catalog`, **Then** the Cortex XDR plugin's operations (list/get alerts, get
   incidents, get incident extra data) appear with no source-specific change anywhere in the
   agent's own code.
2. **Given** the same connection, **When** the agent calls `query_signals` for `cortex-xdr`
   scoped to a time window and (optionally) a severity/status filter, **Then** the response is
   Cortex XDR's own alert/incident object shape, returned verbatim (wrapped only in the
   existing thin provenance envelope every other raw-passthrough plugin uses) — never
   normalized into a Landfall-specific shape.
3. **Given** a query scoped to firewall configuration or any other non-alert/incident Cortex
   XDR surface, **When** it is attempted, **Then** the plugin has no operation for it — this
   plugin's scope is alerts/incidents only.

### Edge Cases

- What happens when the stored API key is later revoked or expires on the Cortex XDR side?
  The next `verify()`/read call fails with a distinguishable "credentials rejected" health
  result, the same degraded-connection UI treatment every other adapter already has; no
  incident silently stops updating without a visible cause.
- What happens when Cortex XDR's outbound webhook redelivers the same incident notification
  (e.g. a status change on an incident already opened from an earlier delivery)? The delivery
  attaches to the existing incident by `incident_id` rather than opening a duplicate — the
  same attach-by-external-id behavior CloudWatch/Datadog/Sentry already have via
  `externalRef`.
- What happens when a Cortex XDR tenant uses an **Advanced**-type API key (nonce+timestamp
  hash) instead of Standard? Cortex XDR's API itself cannot distinguish an Advanced key from a
  wrong Standard key (both 401), so this is caught client-side: the connection form asks the
  admin to select `keyType`, and choosing `'advanced'` fails fast with "Advanced API keys are
  not yet supported — generate a Standard key instead" before any API call is made (FR-005).
  Advanced-key support itself is explicitly out of scope for this feature (see Assumptions).
- What happens when the webhook body carries a `network_artifacts`/`file_artifacts` array (an
  incident with existing artifact enrichment) versus a bare, newly-created incident with
  neither field present? Both are accepted; the fields are optional in the discriminator and
  in the mapped incident fields, degrading to "no artifact detail yet" rather than rejecting
  the payload.
- What happens when the FQDN or API base the admin enters doesn't resolve, or resolves to a
  non-Cortex-XDR host? `verify()`'s real API call fails (network error or an unexpected
  response shape) and is reported as a connection failure, not silently treated as success.

## Requirements *(mandatory)*

### Functional Requirements

**Connection adapter (US1 / issue #646)**

- **FR-001**: System MUST provide a Cortex XDR connection adapter implementing the same
  `IntegrationAdapter` port every other provider (Sentry, Datadog, AWS, …) implements, with a
  config schema of: API key (secret), API key ID (secret), and a tenant API base URL field
  storing the FULL origin (scheme + host, e.g. `https://api-<tenant>.xdr.us.paloaltonetworks.com`
  — not a bare hostname), matching Sentry's `apiBase` field shape so the existing `type: 'url'`
  SSRF check (which parses the stored value with `new URL()`) accepts it (see research.md
  Decision 2).
- **FR-002**: `verify()` MUST make one real, low-privilege Cortex XDR API call using the
  supplied credentials and return a typed pass/fail health result, distinguishing "credentials
  rejected" from "host unreachable" wherever the underlying response makes that distinguishable
  — mirroring Sentry/Datadog's own verify() error-branching.
- **FR-003**: The adapter MUST declare capabilities `['telemetry', 'security']` — `'telemetry'`
  is the tag `marketplace.service.ts`'s `SOURCE_CAPABILITY` and `integrations.service.ts`'s
  install/configure-time gates actually key off (without it this is not a telemetry source at
  all: it would not appear in the telemetry marketplace surface and would fail the install-time
  filter), and `'security'` is the tag already introduced by the GuardDuty adapter/plugin (epic
  #627/#631) — no second tag name is created for the security concept. This matches the AWS
  adapter's own precedent (`['telemetry', 'cloud', 'security']`), not a security-only tag set.
- **FR-004**: The API key and API key ID MUST be stored only via the same secret-storage
  mechanism every existing adapter with a `type: 'secret'` config field already uses — never a
  plaintext database column.
- **FR-005**: The adapter MUST support the Standard API key type only. An Advanced-type key
  (nonce+timestamp hashed auth) is out of scope for this feature (see Assumptions). Because
  Cortex XDR's own API returns a generic 401 for both a wrong Standard key and a syntactically-
  valid-but-Advanced key (the server cannot distinguish these), the connection form MUST ask
  the admin to select the key type (`keyType: 'standard' | 'advanced'`, defaulting to
  `'standard'`) at configure time; selecting `'advanced'` MUST fail fast client-side (before any
  API call) with the message "Advanced API keys are not yet supported — generate a Standard key
  instead", rather than promising a distinguishable server-side error that the API cannot
  actually produce.

**Inbound trigger (US2 / issue #647)**

- **FR-006**: System MUST add a Cortex XDR `TriggerProvider` on the existing shared
  `POST /triggers` surface, authenticating via `hmac-sha256` `TriggerAuthMode` — the same
  dedicated HMAC verification mode PagerDuty/GitHub already use — using the
  `X-XDR-HMAC-SHA256` signature header Cortex XDR's own webhook delivery sends, keyed off a
  per-organization webhook secret configured in Cortex XDR's own notification settings. This is
  a deliberate departure from the shared ingest-token/bearer-token surface CloudWatch/Datadog/
  Coralogix/Sentry/Grafana/Remote use (see research.md Decision 7 / M4-M5 correction):
  HMAC-authenticated providers are checked via their own dedicated mode and are never
  field-sniffed against those providers' `detects()` at all, so no new authentication
  *mechanism class* is introduced (the repo already has `hmac-sha256`), even though this is not
  the ingest-token mechanism.
- **FR-007**: The provider MUST structurally recognize a Cortex XDR incident/alert
  notification webhook body via a discriminator function (a required `incident_id` marker),
  used only after HMAC signature verification has already succeeded — it does not need to be
  structurally distinguishable from any ingest-token-surface provider's payload, because it is
  never evaluated against that surface at all.
- **FR-008**: The provider MUST be registered as its own `hmac-sha256`-mode entry, which by
  construction cannot change what any ingest-token-surface provider's `detects()` accepts
  (different auth mode, different code path, per `TriggerProviderRegistry`'s dispatch-by-mode
  behavior) — the "narrowest-last" ordering rule that governs the shared ingest-token surface
  does not apply to it.
- **FR-009**: A payload recognized as a Cortex XDR delivery MUST map to the pipeline's
  normalized trigger shape: title, occurrence time, severity hint, and a raw summary derived
  from the incident's real fields (`incident_id`, `severity`, `status`, `creation_time`,
  `description`, `alert_count`, `alert_sources`, and — when present — `network_artifacts`/
  `file_artifacts`).
- **FR-010**: A repeat delivery for the same Cortex XDR `incident_id` MUST attach to the
  already-open incident rather than opening a duplicate one, using the same external-reference/
  dedup mechanism every other identity-capable provider (CloudWatch, Datadog, Sentry) already
  has.
- **FR-011**: A body recognized as neither Cortex XDR's shape nor any other registered
  provider's shape MUST be rejected with HTTP 422 and MUST NOT create a partial incident.
- **FR-012**: System MUST add exactly one new entry to the existing source→category mapping
  table, mapping `cortex-xdr` to the `security` category — no other line in that file changes,
  and no new category value is introduced.

**Alerts read plugin (US3 / issue #648)**

- **FR-013**: System MUST provide a Cortex XDR read-only source plugin implementing the same
  plugin port (own directory, own factory, own conformance spec) every existing signals plugin
  (GuardDuty, Security Hub, Sentry, CloudWatch) implements, registered into the existing plugin
  registry.
- **FR-014**: The plugin MUST read the credentials from the connection saved in US1 through the
  same connection-resolution mechanism the existing plugins already use — no separate,
  duplicated credential storage for the read path.
- **FR-015**: Every plugin operation MUST return Cortex XDR's own alert/incident response shape
  verbatim, wrapped only in the existing thin provenance envelope — never normalized into a
  Landfall-specific shape (raw-over-normalized, matching GuardDuty/Security Hub).
- **FR-016**: The plugin's operations MUST be scoped to alerts and incidents only (list/get
  alerts, list/get incidents, incident extra-data), filterable by at least severity, status,
  and a time window; Palo Alto's broader product surface (e.g. firewall configuration) is out
  of scope.
- **FR-017**: The plugin MUST reach the investigator agent purely through the existing dynamic
  discovery mechanism (the signal catalog / query-signals surface) — zero agent-side, per-
  provider special-casing is added anywhere in the diagnosis agent for this source.

**Cross-cutting / Integration Definition of Done (constitution-mandated)**

- **FR-018**: System MUST ship a public docs-site setup guide for connecting Cortex XDR
  (its own page, registered in the docs nav and index, following the existing setup-guide
  pattern), including annotated screenshot placeholders for the real connection flow.
- **FR-019**: System MUST ship a public docs-site page, under the existing "Triggering
  Integrations" area, documenting Cortex XDR's real outbound webhook body and how to point it
  at `POST /triggers` — mirroring the existing per-provider triggering pages.
- **FR-020**: System MUST update the single existing "Integrations architecture" docs page to
  describe Cortex XDR alongside the other security-signal sources, rather than creating a
  second, parallel architecture description.

### Key Entities

- **Cortex XDR connection**: One organization's stored integration config — API key, API key
  ID (both secret-backed), a `keyType` selector (`'standard'` default), and the tenant's full
  API base origin URL (scheme + host, e.g. `https://api-<tenant>.xdr.us.paloaltonetworks.com`).
  One per organization, matching every other provider's connection shape.
- **Cortex XDR-sourced incident**: A Landfall incident whose `provenance.source` is
  `cortex-xdr`, carrying an external reference to the originating Cortex XDR `incident_id` and
  a `category` suggestion of `security`.
- **Cortex XDR alert/incident (read)**: A raw, unmodified Cortex XDR API response object
  (alert or incident, plus incident "extra data" — hosts, users, network/file artifacts)
  surfaced during an investigation, not persisted by Landfall beyond normal signal-query
  caching.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin with real Cortex XDR credentials can go from "not connected" to a
  verified "Connected" status in under 2 minutes, using only the documented setup guide.
- **SC-002**: 100% of well-formed Cortex XDR incident-notification webhook deliveries open or
  correctly attach to a Landfall incident with no manual intervention; 100% of malformed or
  unrecognized deliveries are rejected with no partial incident.
- **SC-003**: Every Cortex XDR-sourced incident is auto-suggested as `security` category at
  open time, with zero source-specific code required outside the one mapping-table entry.
- **SC-004**: An investigator can retrieve Cortex XDR alert/incident context for a connected
  account without any code change to the diagnosis agent — the capability is discoverable
  purely through the existing catalog mechanism.
- **SC-005**: Adding this integration changes exactly one line in the existing source→category
  mapping table and adds no new capability-tag name.

## Assumptions

- Cortex XDR's real API auth model (API Key + API Key ID pair, `Authorization`/`x-xdr-auth-id`
  headers, tenant FQDN base URL) is used, per the corrected framing above — not OAuth2, despite
  the epic title. Cited in research.md against Palo Alto's own current docs.
- Only the **Standard** API key type is supported in this feature. The **Advanced** key type
  (client-side nonce+timestamp HMAC-style hashing before every request) is a deliberately
  deferred follow-up, not a silent gap — recorded as an owed item, the same way this repo
  records other deferred-but-tracked debts (e.g. the Buzz integration's live-check follow-ups).
- Cortex XDR's outbound webhook payload shape for incident/alert notifications is taken from
  Palo Alto's documented field set as corroborated by community-published examples/schemas
  (Cortex XDR does not publish a formal, versioned webhook JSON schema the way Sentry does) —
  `incident_id`, `name`/`incident_name`, `creation_time`, `modification_time`, `status`,
  `severity`, `alert_count`, `description`, `assigned_user_mail`, `alert_sources`, and
  optionally `network_artifacts`/`file_artifacts`. Exact field presence should be confirmed
  against a real webhook delivery from the operator's own tenant during implementation (see
  plan.md's owed live-verification items) before this is treated as fully closed — the same
  "verified, not assumed" standard AWS/LocalStack work is already held to in this repo, and the
  same kind of owed item Buzz's real-relay-event capture (T071) already models.
- The read plugin covers alerts and incidents (list, get, and incident extra-data) — the
  surface epic #648 scoped it to. Response/remediation actions, endpoint isolation, or any
  other Cortex XDR write capability are out of scope (this repo is suggest-only and read-first
  for every integration; nothing here changes that).
- Sibling epic #630 (CrowdStrike Falcon) is untouched by this feature. A shared EDR/XDR
  abstraction beyond the existing `IntegrationAdapter`/`TriggerProvider`/`SourcePlugin` ports is
  explicitly NOT built now — noted as a likely future direction, not designed for here.
- This feature does not require a new incident category value; it exercises the existing
  `security` value from epic #639's already-shipped, extensible vocabulary.
