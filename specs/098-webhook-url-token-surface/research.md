# Phase 0 Research: Webhook URL + Ingest-Token Surface for Alert Sources

## R1 — `INGEST_CAPABLE_SOURCES` is the one place, shared with story #321

**Decision**: A single exported constant, `INGEST_CAPABLE_SOURCES: readonly TriggerSource[]`, in
a new `libs/triggers/src/ingest-capability.ts`, seeded today with `['datadog', 'cloudwatch',
'pagerduty', 'opsgenie']` (the sources that demonstrably reach an incident today, verified by
reading `triggers.controller.ts`/`normalize.ts`/the PagerDuty and Opsgenie dedicated routes).
Story #321 (`specs/096-route-ingest-door/`, routes the multi-source normalizers to the ingest
door) adds `coralogix`/`grafana` to this SAME array when it lands, rather than this feature or
#321 each maintaining their own list.

**Rationale**: FR-001 explicitly forbids a hand-maintained per-provider flag. The alternative —
each of this feature and #321 deciding independently "is this source ingest-capable" — would be
exactly the kind of duplicated classification this codebase has repeatedly closed elsewhere (story
#276's `INTEGRATION_TO_SOURCE` reverse map, story #090's `egressCapable` derivation). Placing the
constant in `libs/triggers` (not `libs/integrations`) is deliberate: it is triggers' own module
that knows which sources have a working ingest path; `libs/integrations` (the adapter/capability
layer this feature's UI reads) crosses it with the existing provider-id↔source knowledge, never
the reverse.

**Alternatives considered**: Deriving capability from each adapter's static `capabilities` array
directly (e.g., adding an `'alerting'` member and hand-setting it per adapter). Rejected — this is
precisely the hand-tagging FR-001 forbids, and it is exactly the failure mode the source epic's
own evidence section documents (PagerDuty/Coralogix declaring capabilities that don't match what
they can actually do).

## R2 — Provider-id ↔ trigger-source mapping stays local and small, not merged into `SOURCE_TO_INTEGRATION`

**Decision**: `ingest-capability.ts` owns a small, local `id → TriggerSource` map for the four (soon
six) ingest-capable providers, not a reuse of `apps/core-api/src/signals/tenant-credential-resolver.ts`'s
existing `SOURCE_TO_INTEGRATION`/`INTEGRATION_TO_SOURCE`.

**Rationale**: `SOURCE_TO_INTEGRATION` answers a different question — "which integration supplies
credentials to READ telemetry from this source" — and conflating it with "can this provider
trigger an incident" would be wrong for real cases: PagerDuty/Opsgenie are ingest-capable but are
not telemetry-read sources at all (they have no entry in `SOURCE_TO_INTEGRATION`), while Azure/GCP
(added by stories #278/#279) are telemetry-read sources with zero ingest capability. Two genuinely
different vocabularies sharing a `source` string in some cases is a coincidence, not evidence they
should be one map.

**Alternatives considered**: Extending `SOURCE_TO_INTEGRATION` with an `ingestCapable: boolean`
per entry. Rejected — it would force every future telemetry-only integration to carry an
irrelevant field, and would put ingest-routing knowledge in a file (`tenant-credential-resolver.ts`)
whose own header describes a narrower, unrelated job (per-tenant credential resolution for reads).

## R3 — The displayed webhook URL is computed, not typed

**Decision**: The web panel computes the displayed URL from the app's own already-known API base
(the same config source `apps/web/src/api/client.ts`'s `fetchJson` already resolves against),
concatenated with the literal `/triggers` path — never a second, independently maintained string
constant.

**Rationale**: FR-005/FR-009/SC-003 require the displayed URL to be provably the real route. A
second hard-coded literal (even a correct one today) is exactly the kind of copy that silently
drifts if the route ever moves — the same failure class story #212 named "line citations drift"
for and the codebase has repeatedly caught (e.g., story #088's quickstart smoke-test path
correction). Computing it from the one config value the client already trusts closes that off
structurally.

**Alternatives considered**: A new backend field on the `listProviders` response carrying the
literal URL, computed server-side from `AppConfigService`. Considered and left as an
implementation-time choice for `/speckit.tasks` (either is FR-005-compliant); the load-bearing
requirement is "computed once from a single source," not which side computes it.

## R4 — Rotation confirmation reuses the existing destructive-action pattern

**Decision**: The re-issue flow uses this codebase's existing "confirm with stated consequence
before the destructive action fires" UI pattern (already established for org-settings toggles
elsewhere in `apps/web`), rather than a bespoke modal design.

**Rationale**: FR-007 only requires the consequence be stated before confirmation, not any
particular visual treatment — reusing the existing pattern avoids introducing a second
confirmation-UX convention into the codebase for no requirement-driven reason.
