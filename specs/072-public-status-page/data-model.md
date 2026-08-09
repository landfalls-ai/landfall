# Phase 1 Data Model: Public Status Page + Subscribers

## New: `Organization.publicStatusPageEnabled`

```
Organization {
  ...existing fields...
  publicStatusPageEnabled Boolean @default(false) @map("public_status_page_enabled")
}
```

Mirrors `guestJoinEnabled` exactly: a plain boolean column, admin-write-gated,
default false, read/written through `OrganizationsService.getPublicStatusPage`/
`setPublicStatusPage` (new methods alongside the existing `getGuestJoin`/
`setGuestJoin`).

## New: `StatusPageSubscriber`

```
model StatusPageSubscriber {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid

  email     String    @db.Citext

  /// NULL until confirmed. Single-use — cleared (not just marked) once
  /// consumed isn't required; presence of confirmedAt is the source of truth.
  confirmTokenHash   String?   @map("confirm_token_hash")
  confirmExpiresAt   DateTime? @map("confirm_expires_at") @db.Timestamptz(6)
  confirmedAt        DateTime? @map("confirmed_at") @db.Timestamptz(6)

  /// Long-lived, not single-use (research.md Decision 3). Present from
  /// creation so an unsubscribe link can be included in the confirmation
  /// email itself, not only in later notification emails.
  unsubscribeTokenHash String  @map("unsubscribe_token_hash")

  unsubscribedAt DateTime? @map("unsubscribed_at") @db.Timestamptz(6)

  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id])

  @@unique([tenantId, email])
  @@index([tenantId])
  @@map("status_page_subscribers")
}
```

Tenant-scoped, `FORCE ROW LEVEL SECURITY` (migration `0031_public_status_page`,
mirroring `VoiceRecording`/`IntegrationConfig`'s established shape). The
`@@unique([tenantId, email])` constraint is what satisfies FR-010 structurally
— a second subscribe attempt for the same (org, email) is an update to the
existing row (regenerating the confirm token, since the old one may have
expired), never a second row, so at-most-one-active-subscription holds by
construction rather than by application-level dedup logic that could be
bypassed by a race.

**States** (derived, not stored as an enum):
- **Pending**: `confirmedAt IS NULL AND unsubscribedAt IS NULL` — inert, no
  notification sent (FR-007's "unconfirmed subscription is inert").
- **Confirmed**: `confirmedAt IS NOT NULL AND unsubscribedAt IS NULL` —
  receives notifications while the org's `publicStatusPageEnabled` is true
  (FR-011).
- **Unsubscribed**: `unsubscribedAt IS NOT NULL` — terminal, receives
  nothing. Re-subscribing the same email creates a fresh pending cycle by
  updating the same row (new confirm token, `unsubscribedAt` cleared),
  consistent with the unique constraint.

## Modified (no schema change): Comms message shape

No new column or field. The existing `channel` value on a drafted comms
message gains one reserved value (research.md Decision 2):
`'public-status'`. `reduceMessage`/`reduceAll` (from `@landfall/comms`) are
unchanged — this spec's `PublicStatusService` reads the same projected
message shape every other comms consumer reads, filtering client-side (in
the new service, not in the library) on `channel === 'public-status' &&
state === 'approved'`.

## Notification dedup (no new table, but NOT automatic — verified by reading the code)

**Correction from an initial assumption during planning**: `CommsService.approve()`
has **no guard against being called twice** for the same `messageId` — the
existing endpoint (`POST .../messages/:messageId/approve`) will happily
append a second `comms.message.approved` event on a retry or double-click.
SC-003's test scenario ("approves the same message object twice") exists
precisely because this is real, observed behavior, not a hypothetical.

**Therefore** the notification hook this spec adds to `approve()` MUST itself
check, using the events already fetched at the top of that method (before
`this.append()` runs), whether an `approved` event for this `messageId`
already exists. Only the **first** approval for a given `messageId` triggers
a notification dispatch; a second or later approval of the same message
updates nothing about visibility (the message was already public) and MUST
NOT re-notify. This still needs no new table — the existing event list
`approve()` already reads is sufficient — but it is an explicit, testable
piece of logic in the hook itself, not a property that holds "for free."

