# Phase 0 Research: Opsgenie ack/close parity (sunset-aware)

## R1: Build on `libs/remediation`, not `CommsService`

**Decision**: Follow story #214's precedent directly — `OpsgenieWriteAdapter
implements WriteAdapter`, registered in the existing `RemediationService`.

**Rationale**: #214's `research.md` R1 already made this exact case for
PagerDuty ("an API write to create/ack/resolve an incident... is a genuine
mismatch for a message-shaped `OutboundMessage` type"). An Opsgenie
alert-acknowledge/close call is the same shape of action, not a message.
Reusing the identical decision avoids re-litigating a question this
codebase already answered once for the same epic.

**Alternatives considered**: feature-009's `CommsService`/`OutboundMessage`
— rejected for the same reason #214 rejected it.

## R2: Two independent adapters, not a shared PD/OG write abstraction

**Decision**: `OpsgenieWriteAdapter` and (once #214 lands)
`PagerDutyWriteAdapter` stay two separate files with no shared base class
beyond the existing generic `WriteAdapter` interface `libs/remediation`
already defines.

**Rationale**: Spec User Story 3 / FR-009 is explicit and non-negotiable:
Opsgenie-write code must be deletable as a self-contained unit at EOL
(2027-04-05) without touching PagerDuty's write path. A shared abstraction
between the two — even a well-intentioned "avoid duplication" refactor —
would violate that by construction. The `WriteAdapter` interface itself is
fine to share (it's generic, serves every provider including the existing
`AwsRemediationAdapter`, and deleting one implementation of it never
requires touching the interface).

**Alternatives considered**: A shared `PagingWriteAdapterBase` with
PD/OG subclasses — rejected: exactly the coupling User Story 3 forbids.

## R3: Room-link note is a single event, not an ongoing mirror

**Decision**: `opsgenie.note.linked` fires once, on the `opsgenie_alert_links`
insert (story #207's linking moment). No status-mirror kind, unlike
`061-pd-writeback-notes`'s `pagerduty.note.mirrored{kind:'status-mirror'}`.

**Rationale**: The GitHub issue's own acceptance criteria for #216 list
only "Room link added as OG alert note" — no ongoing status-sync
requirement analogous to PagerDuty's Story 2. Building the fuller mirror
mechanism here would be scope creep beyond what the story (explicitly
"deliberately minimal") asks for, and beyond what's justified for a
product whose own EOL date is already set.

**Alternatives considered**: Full parity with `061-pd-writeback-notes`'s
two-story mirror design — rejected as over-scoped for this story's own
stated minimalism.

## R4: Credential field naming — `writeApiKey`, matching Opsgenie's own vocabulary

**Decision**: Name the new credential field `writeApiKey` (Opsgenie's API
docs call the credential an "API key," not a "token" — PagerDuty's own docs
use "token," which is why #214 named its field `writeApiToken`). Same
separation-from-read-credential rationale, different field name to match
each provider's own terminology and avoid a misleading label in the
integrations UI.

**Rationale**: Consistency with the *pattern* (separate, tenant-scoped,
never-inherited-from-read) matters more than consistency with the literal
field name across providers; using the provider's own vocabulary in the
admin-facing config reduces confusion for an operator reading Opsgenie's
own documentation side-by-side with Landfall's settings page.

**Alternatives considered**: `writeApiToken` verbatim, for naming
consistency with #214 — rejected as a minor but avoidable UX inconsistency
with Opsgenie's own terminology.
