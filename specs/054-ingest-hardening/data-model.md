# Data Model: Paging-Tool Ingest Hardening

This story adds **no new persisted entity, no migration, and no schema change**. It reads and
asserts against entities owned by sibling stories #206 and #207.

## Entities this story depends on (owned elsewhere, not modified here)

### Incident (existing, feature 001/002)
The target of an open-or-attach decision. This story's tests assert an incident is created
exactly once per distinct provider-side alert, and never as a side effect of a rejected request.

### Provider alert-link (owned by #206 for PagerDuty, by #207 for Opsgenie — e.g. `OpsgenieAlertLink`)
A per-tenant row mapping a provider's own alert/incident identifier to the Landfall incident it
opened or attached. This is the mechanism FR-004 (idempotent replay) is verified against: a
redelivered webhook for an already-linked provider alert ID must resolve to the existing link,
never create a second one.

### Timeline event (existing, feature 002 event-sourcing core)
`*.created`/`*.acknowledged`/`*.closed`-class events appended by #206/#207's controllers. This
story's replay assertions (FR-004) check that a redelivered webhook appends **zero** additional
events for an already-recorded provider-side event, using the timeline-identity-check pattern
(research.md R2) rather than a new dedup mechanism.

### Per-org ingest secret (owned by #206/#207, itself built on feature 041's `SecretsBackend`)
The credential the guard verifies a request against. This story does not read or store the secret
value itself; FR-008/FR-009's documentation tells an admin where to find and rotate it via the
existing integrations UI (feature 041), not a new mechanism.

## State this story does introduce (non-persisted)

None. All state manipulated by this story's tests is either read-only assertion against the above
entities, or transient in-test fixtures (mock guard dependencies per research.md R5) that are
never written to any store.
