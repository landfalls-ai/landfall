# Quickstart: Opsgenie ack/close parity (sunset-aware)

No new REST endpoint (the ack/close actions ride the existing generic
`/remediation` propose/approve/execute routes) and no new UI surface beyond
two entries in the existing action-type picker.

## Prerequisites

- `pnpm dev:up` running.
- An incident with a row in `opsgenie_alert_links` (from story #207's
  inbound path, or inserted directly for a local test since #207's full
  service was still partial at the time this spec was written).
- A fake/mocked Opsgenie write client for local verification (mirroring
  `libs/integrations/test/opsgenie-teams-telegram.spec.ts`'s fixture
  style).

## Ack/close action

1. Propose an `opsgenie.alert.acknowledge` action against a linked
   incident via the existing `/remediation` propose route.
2. Confirm it appears pending — nothing sent to Opsgenie.
3. Approve it as a human. Confirm exactly one Opsgenie API call is made and
   the outcome lands on the timeline with the approval's provenance.
4. Repeat for `opsgenie.alert.close`.
5. Attempt the same on an incident with NO linked alert. Confirm the
   propose call itself is refused with an honest reason (FR-003) — no
   pending proposal is created.

## Room-link note

1. Insert (or trigger via #207's path) an `opsgenie_alert_links` row.
2. With real OG-write egress off (default), confirm an
   `opsgenie.note.linked{outcome:{status:'simulated'}}` event appears.
3. Insert the same alert-id link again (idempotency check). Confirm no
   second note event.
4. With real OG-write egress on and `writeApiKey` configured, repeat step 1
   and confirm an approval-gated draft that sends once approved.

## Fail-closed check

1. On a tenant with real OG-write egress on but no `writeApiKey`
   configured, propose and approve an ack/close action.
2. Confirm the outcome is recorded as `not-configured`, never a silent
   success or a call using any other credential.

## Deletability check (User Story 3)

1. List every file this feature added or touched (per plan.md's Project
   Structure section).
2. Confirm none of them are files also serving PagerDuty's write path
   (`opsgenie-write.adapter.ts`, `opsgenie-note.service.ts`,
   `opsgenie-note.ts`, and the one new field on `opsgenie-adapter.ts` are
   the full set).
3. Confirm deleting that set plus its `RemediationService` registration
   line leaves the AWS and PagerDuty write adapters, and the generic
   `/remediation` routes, functioning unmodified.
