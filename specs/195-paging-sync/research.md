# Phase 0 Research: Bi-Directional Paging-Tool Sync

**Revised 2026-09-11** after the mandatory senior design review (7 must-fix). Superseded/added
decisions are marked. R1-R3, R5, R7-R8 are carried over with edits; R4, R6 are rewritten; R9-R12
are new.

## R1: PagerDuty write surface — REST API v2, not Events API v2

**Decision** (unchanged): `PUT /incidents/{id}` (acknowledge/resolve, body
`{incident: {type: "incident_reference", status: "acknowledged" | "resolved"}}`),
`POST /incidents/{id}/notes` (room-link + status notes, body `{note: {content: "..."}}`). Both
require `Authorization: Token token=<REST API key>` plus a `From: <requester email>` header.
**`POST /incidents` (create) is dropped along with the "create" scope decision — see spec.md.**

**Rationale**: unchanged from the original draft. **Not validated against a live PD sandbox call**
— the exact `@pagerduty/pdjs` `.put`/`.post` call signature used below is inferred from its
documented shape and is exercised only against the injected-fake-client seam in tests, matching
every existing read method's contract. This is a recorded, open gap (spec.md Assumptions).

**Alternatives considered**: unchanged (Events API v2 rejected — event-shaped, keyed by routing
key, already the *inbound* mechanism).

## R2: Opsgenie write surface — alert-scoped REST endpoints

**Decision** (unchanged): `POST /v2/alerts/{identifier}/acknowledge`, `.../close`, `.../notes`,
authenticated with `GenieKey`. **Addition**: all three accept an optional `user` field in the
request body — Opsgenie's own docs describe it as free-text requester attribution, not validated
against a real Opsgenie account. This feature relies on that field for self-authored-echo
detection (R6, revised). All three are **asynchronous** — `202 {requestId}`, actual outcome
checkable via a separate `GET` on that id; 401/403 (credential lacks Update Access) return
synchronously.

**Nit fix**: Opsgenie also exposes a separate `/v1/incidents` API family. It is correctly unused
here (the alert-scoped v2 surface matches the object model `OpsgenieAlertLink` already indexes),
but "no second write API family exists" was an overstatement in the original draft — one exists,
it's just not the relevant one.

## R3: Trigger granularity — explicit human action per room, not automatic mirroring

**Decision** (unchanged): a write-back drafts only when a human explicitly clicks a per-provider
action. Internal Landfall status/severity transitions never auto-trigger a write.

## R4: Credential reuse, the write-enable flag, and its independence from `isRealEgress` (M5, REWRITTEN)

**Decision**: A tenant-scoped, per-provider, admin-only, audited, default-off boolean
(`pagerduty-write`, `opsgenie-write`), stored as a marker row in the same config store
`EGRESS_FLAG_ID`/`realEgressEnabled` uses — **but computed and consumed as a completely separate
signal, never folded into `isRealEgress`/`realEgressEnabled`.**

**Why this matters (M5)**. `IntegrationsService.getEgressStatus`'s existing computation is:

```ts
realEgressEnabled: (slackConfigured || buzzConfigured || teamsConfigured || telegramConfigured) && flag
```

`pagerDutyConfigured` is computed on the same line but **never joined into that disjunction** —
harmless today because nothing gated behind `isRealEgress` reads or writes PD, but this feature
would have been the first thing to gate a PD write behind that check. Doing so naively means: an
org with PagerDuty configured and **no chat provider** — this feature's own target customer per
the epic's "Why" — computes `isRealEgress() === false` forever, so a `PagerDutyCommsAdapter` gated
behind `if (isRealEgress) { ...construct... }` (the exact pattern `SlackCommsAdapter`/
`BuzzCommsAdapter` use) never constructs, and every PD send silently falls through to
`SimulationCommsAdapter` and resolves `simulated: true` forever, with the write-enable flag turned
on and doing nothing. This is the identical bug class the Buzz feature's own senior review already
caught and fixed for `buzzConfigured` (`comms.service.ts`'s header comment records that fix) —
reintroduced here on a new provider was exactly the trap.

**Decision, explicit**: paging write-enable is **independent** — decision (a) of the two the review
offered, not (b) (folding `pagerDutyConfigured`/`opsgenieConfigured` into the shared disjunction).
Rationale for (a) over (b): the new flag is *already* the tenant's specific, deliberate opt-in for
this exact capability; requiring the *general* chat-egress kill switch on top of it would be
double-gating a decision the admin already made explicitly, and double-gating is precisely what
produced the PD-only-org dead-feature bug in the first place. `isRealEgress` stays scoped to chat
providers, unchanged by this feature. `pagerDutyConfigured`/`opsgenieConfigured` remain informational
fields on `EgressStatus` (used elsewhere for read-only display), untouched.

**Mechanically**: `CommsService.adaptersFor` constructs `PagerDutyCommsAdapter`/
`OpsgenieCommsAdapter` **unconditionally** (outside the `isRealEgress` `if`), always registering
them for `pagerduty:`/`opsgenie:` channels. Each adapter resolves its OWN write-enabled flag +
credential at `send()` time (mirroring `BuzzCommsAdapter`'s own `resolveConfig` pattern) and
returns an explicit `failed` result — never a silent `simulated: true` — when writes are not
enabled or not configured (S7, see R11).

## R5: Mechanism — extend the feature-009 comms gate, not `propose_action`

**Decision** (unchanged): PD/OG writes are new `kind`s (`pd-action`, `og-action`) riding the
existing `draft → approve → send` lifecycle, selected in `CommsService.adaptersFor` by channel
prefix. **See R9 (M4) for the one structural addition: the standing-approval refusal.**

## R6: Loop-safety — recognizing Landfall's own writes on the inbound webhook path (M6/M7, REWRITTEN)

The original draft proposed a note-marker (rejected, M6) and an email comparison against a PD
webhook field that does not exist (rejected, M7). Both are replaced:

**PagerDuty (M7)**. PD's real webhook `event.agent` is a `user_reference` (`{id, type, summary}`),
never an email, and the existing parser (`libs/triggers/src/pagerduty.ts`) drops it entirely.
Fix: (1) extend `PdWebhookEvent`/`PdIncidentData`... actually `PdWebhookEvent` directly, with an
`agent?: {id: string; type: string}` field, parsed from `event.agent` in
`parsePdWebhookEnvelope`. (2) At write-enable time, resolve `writeAsEmail` → a real PD user id via
the read-only `GET /users?query=<email>` endpoint (the stored REST token already has read scope
for this) and store `writeAsUserId` alongside it — this ALSO gives FR-005 real pre-validation of
`writeAsEmail` that the original draft explicitly said it would not do (a deliberate improvement,
forced by M7's own fix). (3) Compare **ids**: `event.agent?.id === storedWriteAsUserId`.

**Scope note, carried over from the review**: `PD_EVENT_TYPES` is still `{triggered, escalated,
resolved}` — an ack produces `unsupported_event_type` and is dropped before it would ever reach
this check, and "create" is now out of scope entirely (M2/M3). So the **only** PD self-authored
echo this feature can actually produce, and therefore the only one implemented, is
`incident.resolved`.

**Opsgenie (M6)**. The OG inbound dispatch table (`OPSGENIE_ACTION_EVENTS`) only handles
`Acknowledge`/`Close` — `AddNote` is explicitly in the "unhandled, costs nothing" bucket, so a
note-marker suppresses a webhook that was never going to produce a timeline event in the first
place; the real loop risk is a Landfall-initiated acknowledge/close producing a real
`Acknowledge`/`Close` echo. Fix: every OG write Landfall performs (acknowledge, close, note — note
included for consistency even though it's moot today) sets `user: 'landfall-writeback'` in the
request body (R2's free-text attribution field). `normalizeOpsgenie` gains one more mapped field,
`actor` (`str(p, 'username') ?? str(asRecord(p['alert']), 'username')`, defensively, same
"map never interpret" discipline as every other field it maps). `OpsgenieLinkService.recordAction`
(or its caller) short-circuits to `{outcome: 'ignored'}`, with no timeline event, when
`normalized.actor === 'landfall-writeback'` — checked **before** the existing `(type,
opsgenieAlertId, actionAt)` redelivery dedup, which cannot catch this case on its own (the review's
own note: `actionAt` genuinely differs between the human's original action and Landfall's echo of
it, so they are not "the same recorded action" by that check's own identity).

**Alternatives considered** (carried over): a time-window suppression (racy, rejected); making
Landfall's writes anonymous (rejected — PD requires `From` regardless, and attribution is a
feature per Principle IV, not something to hide).

## R7: Opsgenie EOL isolation (2027-04-05)

**Decision** (unchanged): the OG write path (adapter methods, `OpsgenieCommsAdapter`, controller
routes, config-schema additions) lives in its own file(s), no shared abstraction with the PD write
path beyond the comms `kind`/`channel`-prefix convention (which both already share structurally
regardless of Opsgenie).

## R8: Integration Definition of Done

**Decision** (unchanged): PD/OG going read-write is a material change to an existing integration,
not a new one — docs extend the existing PagerDuty/Opsgenie setup pages, agent access and
incident-triggering are unchanged by design (FR-013), the shared architecture page is extended.

## R9: The M4 fix, mechanically — where the standing-approval refusal lives

**Decision**: `CommsService.approve(slug, incidentId, author, messageId, version, opts?)` gains an
optional `opts: { viaStandingApproval?: boolean }`. When `opts.viaStandingApproval` is `true` and
the drafted message's `channel` is a paging channel (`channelKindOf(channel) ∈ {'pagerduty',
'opsgenie'}` — reusing the existing `channelKindOf` helper from `libs/comms/src/adapter.ts`),
`approve()` throws `ForbiddenException` before recording an `approved` event. `CommsController`'s
real HTTP route never sets this option (a genuine per-message human click is always fine,
regardless of channel), so **no existing behavior for a human clicking Approve changes.** The
**only** call site in the codebase that programmatically approves on a human's behalf —
`ChannelMirrorService.bridgeEntry`'s standing-approval branch — is updated to pass
`{ viaStandingApproval: true }`.

**Rationale for putting the guard in `CommsService` rather than in `ChannelMirrorService`**: the
review's own concern is forward-looking ("a future feature that widens standing approval silently
inherits paging-write authority with no additional review") — a guard placed only in
`ChannelMirrorService` protects against today's one caller but not tomorrow's. `CommsService.
approve()` is the single chokepoint every approval — human or programmatic — already passes
through, so it is the only place a code-level guarantee can actually hold structurally.

**Consequence for FR-007** (mirroring an approved status-update into a PD/OG note): this guard
means FR-007's mirror **cannot** be implemented by literally reusing `ChannelMirrorService`'s
auto-send mechanism (that mechanism IS the standing-approval path this guard exists to block for
paging channels). FR-007 is therefore redesigned: a human explicitly addresses a second copy of a
status-update draft at the PD/OG note channel, as their own deliberate per-message decision,
requiring its own ordinary (non-standing) approval — "reusing channel-mirror allow-list
discipline" now means reusing the *concept* (only `status-update`/`milestone` kinds are eligible
to be mirrored this way, not e.g. `bridge-entry` chat noise), not the mechanism.

## R10: The M1 fix, mechanically — channel encoding (`libs/comms/src/paging-target.ts`)

**Decision**: A new small module, structurally identical in spirit to
`libs/buzz-bridge/src/target.ts`'s `parseBuzzTarget`/`encodeBuzzTarget`:

```
pagerduty:acknowledge:<pdIncidentId>
pagerduty:resolve:<pdIncidentId>
pagerduty:note:<pdIncidentId>
opsgenie:acknowledge:<ogAlertId>
opsgenie:close:<ogAlertId>
opsgenie:note:<ogAlertId>
```

`parsePagingTarget`/`encodePagingTarget` validate the provider, the action against a fixed
per-provider allow-list, and a non-empty id with no embedded `:`. This is the **only** parser of
the string; `PagerDutyCommsAdapter`/`OpsgenieCommsAdapter`, the room-link-note draft builder, and
the frontend action-button component all use it. Because `channel` is already part of
`versionOf`'s hash and every `drafted`/`sent` event's payload (`messages.ts`, unchanged), the verb
is version-bound and reconstructable **for free** — zero changes to `OutboundEnvelope`,
`DraftBody`, `versionOf`, or `reduceMessage`. This directly resolves S9 as well: since there is no
`action` field, there is nothing for `comms.controller.ts`'s `DraftBody` or `CommsService.draft()`
to silently drop — they are, truthfully, unchanged.

## R11: The S7 fix — explicit rejection at both draft and send time

**Decision**: `CommsService.draft()` checks, for a `pagerduty:`/`opsgenie:` channel, whether that
provider's write-enable flag is currently on for the tenant; if not, it throws
`ForbiddenException({error: 'paging-writes-not-enabled', provider})` **before** any event is
appended — nothing sits on the timeline that could never be approved. As defense-in-depth for the
"flag flipped off between draft and send" race (spec.md Edge Cases, S8: the flag is never
auto-flipped by a *failed write*, but an admin can still deliberately disable it), each adapter's
own `send()` re-checks the live flag and returns an explicit `{ok: false, simulated: false, error:
'...writes not enabled...'}` — never falls through to `SimulationCommsAdapter`, because (per R4)
the paging adapters are always registered and are therefore always the ones that answer a paging
channel; `SimulationCommsAdapter` would only ever be reached for a channel prefix nothing claims,
which a paging channel never is once these adapters exist.

## R12: S1 — single-connection-only for v1

**Decision**: `IntegrationsService.setPagingWriteEnabled` counts the tenant's stored connections
for that provider (`store.list(tenantId)` filtered by `integrationId`); enabling is refused
(`400`) when there is more than one. This makes "which connection's credential does a write use"
unambiguous without threading a `connectionId` dimension through the channel string, the write-
enable flag, or the comms gate — deferred as a follow-up alongside multi-connection paging in
general, consistent with how `SINGLE_CONNECTION_PROVIDERS` already handles a narrower case
(Datadog) elsewhere in this service.
