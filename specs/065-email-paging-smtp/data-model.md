# Phase 1 Data Model: Email Paging via Existing SMTP Mailer

No new database table and no migration. This feature is entirely a projection/rendering
addition on top of existing event-sourced state (Principle IV) plus one additive
non-secret flag reusing an existing row. Documented here for completeness per the
plan template.

## Entities (conceptual, not persisted as new tables)

### Page email (rendered value, not stored)

A `RenderedEmail` (from `@landfall/email-templates`) built at send time from:

| Field | Source | Notes |
|---|---|---|
| `to` | `OnCallResponder.email` | Existing field on the roster projection (`libs/oncall/src/types.ts`); no new field. |
| `displayId` | Incident state's human-readable id | Never the raw incident UUID (Principle II / feature 024 guardrail), matching `incident-invite.ts`. |
| `title`, `severity`, `entity`, `impact` | Incident state | Passed through `singleLine()`-style bounding before touching subject/header, same helper `incident-invite.ts` uses. |
| `joinUrl` | Existing paging `dashboardUrl` (`PagingInput.dashboardUrl`) | Same link already carried in the Slack paging notification — no new URL-minting logic. |
| `ackUrl` | Story #209's acknowledgement-link mechanism, when available | **Optional.** Absent → template omits the acknowledgement section entirely (no broken link). |

Not persisted: this is a pure function of existing `comms.message.*` timeline event payload data (feature 009/028), rendered fresh on each send attempt — exactly like the Slack paging body is rendered fresh from `PagingInput` today.

### Email channel target (string convention, not a new type)

`email:<address>` — a new recognized shape for the existing `channel: string` field already carried on `OutboundDraftInput`/`OutboundEnvelope` (`libs/comms`). No schema change: `channel` was always a free-form string; this adds one more shape `CommsAdapter.supports()` implementations can recognize, alongside the existing `U…`/`C…`/`#…`/`slack:unmatched:<id>` shapes.

### Email real-egress flag (additive field on an existing row)

Extends the existing `EGRESS_FLAG_ID` marker row's `nonSecrets` JSON (already used for `realEgressEnabled`, the Slack flag) with one more key:

| Key | Type | Default | Set by |
|---|---|---|---|
| `emailPagingRealEgressEnabled` | boolean | `false` (absent → treated as false) | Admin-only `setEmailRealEgress(slug, enabled)`, mirroring the existing `setRealEgress` |

No migration: `nonSecrets` is already a flexible JSON column on the `integration_configs` row (feature 041); this is an additive key, read the same defensive way (`Boolean(byId.get(EGRESS_FLAG_ID)?.nonSecrets?.['emailPagingRealEgressEnabled'])`) the existing `realEgressEnabled` key already is.

## State transitions

None beyond what feature 009/028 already define. A page email rides the existing `comms.message.drafted` → `comms.message.approved` → `comms.message.sent` | `comms.message.failed` event sequence unchanged; this feature only adds one more adapter that can serve the `sent` transition and one more channel-string shape that can appear in `drafted`'s payload.

## Validation rules

- A responder with no `email` field on their `OnCallResponder` record MUST NOT be routed to `email:<address>` (there is no address to build) — `buildPagingNotification` falls back to today's `slack:unmatched:<id>` sentinel behavior for that responder (still simulated, still clearly labeled, per spec Edge Cases).
- Every string interpolated into the email subject or any header MUST pass through the existing bounded single-line sanitizer before use (FR-006) — enforced structurally by having the template only ever construct headers from that helper's output, never from raw incident state fields directly.
