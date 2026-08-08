# Quickstart: Writeback — Landfall room link + status into PD incident notes

This feature has no new UI and no new REST endpoint — it is an internal,
event-driven mirror. Verification is via the existing PagerDuty inbound
webhook (story #206), the existing on-call egress toggle (feature 028), and
the existing remediation/comms proposal surface (feature 007/009), all
already exercised in local dev.

## Prerequisites

- `pnpm dev:up` running (Postgres, Redis, NATS, LocalStack).
- Story #206 (PagerDuty inbound ingest) working — a tenant with the PD
  signing secret configured, or the existing `pagerduty-webhook.spec.ts`
  fixtures.
- Story #214's `writeApiToken` field present on the PagerDuty provider
  config (once `060-pd-write-actions` has merged; until then, the
  real-egress path of this feature's own tests uses a fake credential the
  same way `pagerduty-oncall.contract-spec.ts` does).

## Simulated path (default posture)

1. Configure a tenant's PagerDuty read-only token (feature 028) only —
   leave real PD-write egress OFF (the default).
2. Trigger or create-link a PagerDuty incident (story #206 inbound, or
   story #214 outbound create).
3. Confirm a `pagerduty.note.mirrored { egressMode: 'simulated', outcome:
   { status: 'simulated' } }` event appears on the Landfall incident's
   timeline, and confirm (via a fake/mocked PD client in tests, or by
   inspecting outbound call assertions) that no PagerDuty API call was
   made.
4. Cause a material, allow-listed status change (e.g. resolve the
   incident). Confirm a second `pagerduty.note.mirrored` simulated event
   appears, `kind: 'status-mirror'`.

## Real-egress path

1. On the same tenant, configure the PagerDuty `writeApiToken` and enable
   real PD-write egress (the same admin toggle `channel-mirror.service.ts`
   already reads via `IntegrationsService.isRealEgress`).
2. Repeat the link/status-change steps above.
3. Confirm each draft now appears as a pending proposal in the existing
   feature-009/007 proposal surface (same UI story #214's PD write actions
   and feature 028's channel-mirror refreshes already use).
4. Approve the proposal as a human. Confirm the note is sent exactly once
   (via the fake/mocked PD client) and the timeline shows
   `outcome: { status: 'sent', sentAt: ... }`.
5. Leave a draft unapproved. Confirm no PagerDuty call is ever made for it.

## Loop-safety check

1. Post a note through this feature (either path above).
2. Synthesize an inbound PagerDuty webhook delivery representing an event
   caused by that note (matching this feature's own marker, per
   research.md R3).
3. Confirm story #206's `PagerDutyWebhookService` recognizes and ignores
   it — no new timeline event, no duplicate `pagerduty.note.mirrored`
   draft.

## Fail-closed check

1. On a tenant with real PD-write egress ON but no `writeApiToken`
   configured, trigger a link or status-change event.
2. Confirm the resulting `pagerduty.note.mirrored` event records
   `outcome: { status: 'failed', reason: 'not-configured' }` — never a
   silent drop, never an attempt using the read-only token.
