# Contract: Fingerprint Dedup

No new HTTP endpoint — this feature changes the internal behavior of the existing ingest paths
(`POST /triggers`, `POST /triggers/pagerduty/:slug`, `POST /triggers/opsgenie`) and the incident
read model. Contracts below are internal service/data contracts.

## `TriggersService.ingest()` — the shared core (extended)

Every entry point (`ingestAutomated`, `ingestPagerDuty`, `ingestManual`, `ingestEdgeInvestigation`)
funnels through this private method. It gains a fingerprint attach-or-create step (data-model.md's
decision table), evaluated inside a transaction holding
`pg_advisory_xact_lock(hashtext('fingerprint:<tenantId>:<fingerprint>'))`, mirroring
`PagerDutyWebhookService.decide()`'s locking exactly.

- A `NormalizedTrigger` with no fingerprint (a source not yet computing one, or `manual`/
  `edge-investigation`, which are human-declared and never re-fire automatically) skips this step
  entirely and behaves exactly as it does today — always creates a new incident. This is
  deliberate: FR-008 names the four automated ingest sources, not every trigger origin.
- **Attach** outcome: no new incident; `trigger.refired` appended to the existing incident;
  `TriggerResult` for this call reports the EXISTING incident's id, not a new one.
- **Create (fresh fingerprint)** outcome: unchanged from today's ingest behavior, plus the new
  `fingerprint` field stamped onto `incident.triggered` and a new `alert_fingerprint_links` row.
- **Create (fingerprint's prior incident closed)** outcome: a new incident, `previousIncidentId`
  stamped, the existing link row updated to point at it.

## `AlertFingerprintLinkService` (new, mirrors `OpsgenieLinkService`'s shape)

- `findLink(tenantId, fingerprint, tx?): Promise<{incidentId: string} | null>`
- `isIncidentOpen(tenantId, incidentId, tx?): Promise<boolean>` — reuses `projectState` +
  `isOpenStatus` from `apps/core-api/src/incidents/incident-events.ts`, exactly like
  `OpsgenieLinkService.isIncidentOpen()`.
- `upsertLink(tenantId, fingerprint, incidentId, tx?): Promise<void>` — creates on first sight,
  repoints on a closed-incident re-fire (the behavior `OpsgenieAlertLink` explicitly does NOT
  support, per its own docstring — this is the one place this feature's data model diverges from
  that precedent, deliberately, per research.md R1).

## `TriggersService.bumpRefireCount(org, incidentId, fingerprint): Promise<void>`

Appends `trigger.refired` at the next free sequence number, retrying the optimistic-concurrency
409 the same way `PagerDutyWebhookService.appendAtNextSeq()` already does. Called from three
places: the generic `ingest()` attach branch, `PagerDutyWebhookService`'s own `linked` branch, and
`OpsgenieLinkService`'s equivalent attach branch (research.md R3).

## Read-model addition

`GET /o/:slug/incidents/:id` (or wherever the incident summary is projected for the war room) MUST
surface the visible re-fire count (FR-005) — `1 + count(trigger.refired)` on that incident's
timeline — and, when `previousIncidentId` is present on `incident.triggered`, a reference the UI
can use to link back to it (FR-007). Exact response-field naming is an implementation-time detail,
not fixed by this contract.

## Shared invariant test (mirrors PagerDuty's/Opsgenie's own "Shared invariant" contract notes)

A test asserting the full lifecycle in order: (1) an alert with no prior fingerprint opens exactly
one incident, re-fire count 1; (2) the same alert fires again while still open → still one
incident, count 2; (3) N rapid concurrent re-fires (including simulated cross-replica) → still one
incident, count accurately reflects N+1; (4) the incident is closed, the alert fires again → a
NEW, distinct incident, `previousIncidentId` pointing at the first; (5) two different fingerprints
firing concurrently → two independent incidents, never merged; (6) repeated for each of Datadog,
CloudWatch, PagerDuty, and Opsgenie with identical outcomes (SC-002); (7) cross-tenant: the same
literal fingerprint string in two different tenants never attaches across the tenant boundary.
