# Contract: Comms Paging Write-Back (195)

**Revised 2026-09-11** post senior design review. Extends
`specs/009-comms-collaboration/contracts/comms.md` — same base
`@Controller('o/:slug/incidents/:incidentId/comms')`, same `SessionAuthGuard + PoliciesGuard
member`, same approver/sender = `req.user.sub` rule. No new routes; new `kind`/`channel` shapes
flow through the existing five routes.

## Drafting a paging action

`POST /comms/messages` body:

```jsonc
{
  "channel": "pagerduty:acknowledge:PD1234ABC",  // verb is IN the channel string (M1) — see below
  "kind": "pd-action",                            // or "og-action"
  "body": "optional note text (verb: 'note' only)"
}
```

`channel` is `<provider>:<verb>:<externalId>`:

- PagerDuty verbs: `acknowledge` | `resolve` | `note`.
- Opsgenie verbs: `acknowledge` | `close` | `note`.
- **No `action` field** — an earlier draft of this contract had one; it never reached the adapter
  (the real `OutboundEnvelope` port is `{channel, body, actions?}` and always has been) and was not
  version-bound. Encoding the verb in `channel` instead (the `BuzzCommsAdapter`/`parseBuzzTarget`
  precedent) makes it version-bound for free via the existing `versionOf(channel, body)` hash — zero
  changes to `OutboundEnvelope`, `DraftBody`, or `versionOf`/`reduceMessage`.
- **No `pagerduty:new`/create verb** — creating a new PD incident from the room is out of scope for
  v1 (deferred; see spec.md).

→ `201 { messageId, version, status: 'drafted', body }` — identical response shape to every other
comms `kind`.

**Rejected explicitly, before any event is appended** (`403 { error: 'paging-writes-not-enabled',
provider }`) when the tenant has not enabled writes for that provider — resolved: this spec settles
the earlier `needs-human` flag on exact error code, and settles the spec-vs-contract disagreement on
"reject vs simulate" (S7) in favor of the stricter reading (drafting itself is refused, so nothing
that could never be approved sits on the timeline, and no unset-up org ever sees a response shaped
like a success).

## Approve — refuses a standing/auto approval on a paging channel (M4, NEW)

`POST /comms/messages/:id/approve` is the existing route
(`comms.controller.ts`) unchanged for a real human click — `req.user!.sub` is always the approver,
exactly as every other comms kind. **Internally**, `CommsService.approve()` now accepts an
additional, HTTP-route-inaccessible option `{ viaStandingApproval?: boolean }`; when set AND the
message's `channel` addresses `pagerduty:`/`opsgenie:`, `approve()` throws `ForbiddenException`
before recording an `approved` event. The **only** caller in the codebase that ever sets this option
is `ChannelMirrorService`'s standing-approval auto-send branch (feature 056) — the mechanism this
finding exists to keep off the paging write path (see spec.md's Constitution Check point 3 and
research.md R9). A genuine per-message human click via this HTTP route is unaffected by this change
in every case.

## Send — unchanged surface, new adapter behind it, explicit reject not silent simulate (M5/S7)

`POST /comms/messages/:id/send` is the existing route. `send` is where the real PD/OG API call
happens, via `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter`, **registered unconditionally** in
`CommsService.adaptersFor` (never behind the `isRealEgress` check — M5, see research.md R4: an org
with a paging provider and no chat provider must still get a real write). Response shape unchanged:
`202 { status: 'sent'|'failed'|'rejected', simulated?, reason? }`.

**`simulated: true` is no longer possible for a paging channel** once these adapters exist (they
always claim `pagerduty:`/`opsgenie:` channels, so `SimulationCommsAdapter` never gets a chance to
answer one). Instead, when writes are disabled at send time (a draft approved before an admin
disabled the flag), the adapter itself returns an explicit `failed` outcome with
`reason: 'pagerduty writes not enabled for this tenant'` (or the Opsgenie equivalent) — matching
the draft-time rejection's stricter posture (S7).

For Opsgenie specifically: the write call is asynchronous (`202 {requestId}`); a `sent` outcome
means "Opsgenie accepted the request" and the `output` field carries the `requestId` — it does
**not** mean the acknowledge/close/note actually completed (S4). 401/403 (missing `Update Access`)
come back synchronously and are surfaced as `failed`, preserving the fail-closed permission story.

## Listing

`GET /comms/messages` — unchanged; `pd-action`/`og-action` items appear in the same list as every
other comms kind.

## Inbound — unchanged route, actor-attribution suppression underneath (M6/M7)

`POST /triggers/pagerduty/:slug` and the existing Opsgenie inbound webhook path are unchanged as
routes. Both gain an actor-attribution self-authored check:

- **PagerDuty**: only `incident.resolved` deliveries are checked (the only PD event type this
  feature can actually cause an echo of — see spec.md's scope note). `event.agent?.id` (now parsed
  by `parsePdWebhookEnvelope`, previously dropped) is compared against the tenant's stored
  `writeAsUserId` (resolved once, at write-enable time, from `writeAsEmail`). A match suppresses the
  timeline append and records an audit row (`pagerduty.event.ignored`, `reason:
  'self_authored_echo'`) instead — never a note-marker (rejected, M6) and never an email comparison
  (rejected, M7 — PD's real `agent` field is a `user_reference`, never an email).
- **Opsgenie**: `normalized.actor` (OG's own `username`/`alert.username` field, echoed back
  verbatim from the `user` attribution string every OG write this feature performs sets) matching
  the fixed constant `'landfall-writeback'` suppresses an `Acknowledge`/`Close` delivery before the
  existing `(type, opsgenieAlertId, actionAt)` redelivery dedup even runs (that dedup cannot catch
  this case on its own, since `actionAt` genuinely differs between a human's action and Landfall's
  echo of it).

Both cases still return the webhook's existing `200`/`202` acknowledgment to the provider.

## What is verified by the comms lib spec (`libs/comms/test/comms.spec.ts`), and what's new

Already covered unchanged: no-send-without-approval, at-most-once, version binding.

New for this feature: (1) a `pd-action`/`og-action` draft cannot be approved or sent by a request
with no `req.user`; (2) drafting against a writes-disabled tenant is refused explicitly, not
recorded; (3) a `send` against a writes-disabled tenant returns an explicit `failed` outcome, never
`simulated: true`; (4) `approve()` with `viaStandingApproval: true` against a paging channel is
refused regardless of who granted the underlying standing approval (M4); (5) an org with PagerDuty
configured and no chat provider configured gets a real (non-simulated) write once enabled (M5,
SC-006).
