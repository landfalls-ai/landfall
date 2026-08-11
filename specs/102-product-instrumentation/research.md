# Research: Product Instrumentation

**Feature**: 102-product-instrumentation
**Date**: 2026-08-11
**Method**: every decision below was checked against the source in this repository, not recalled.

---

## R1: The war room does not need to be instrumented at all

**This is the finding that reshapes the feature.** The original review proposed adding
`track()` calls to the war-room UI for message sent, finding posted, widget rendered and
incident resolved. That would have been the wrong design, and reading the code shows why.

Every one of those facts is already a timeline event travelling over the event bus, and
`DomainEvent` (`libs/events/src/domain-event.ts:15`) already carries exactly the fields the
analytics events need:

| DomainEvent field | What it gives us for free |
|---|---|
| `type` | Which fact occurred (`chat.message`, `agent.finding`, `agent.widget.rendered`, `status.changed`) |
| `actorType` | **Person or agent**, which is the single most valuable property in this feature |
| `actorId` | The account id, from which the existing pseudonym is derived |
| `tenantId` | The organization |
| `streamKey` | `incident:{id}` |
| `id` | Globally unique, and its own comment says "Consumers may dedupe on this" |

The subscription pattern is established and copied verbatim from
`apps/core-api/src/diagnosis/chat-reaction.service.ts:76-86`: subscribe to the wildcard
subject `landfall.events.*.incident.*` in `onModuleInit`, and treat a failure to subscribe as
non-fatal.

**Decision**: war-room analytics is **one listener**, not a scattering of UI call sites.

**Consequences, all favourable:**

- Zero changes to any war-room component.
- The distinction between a person and an agent is read from `actorType` rather than inferred,
  so it cannot be wrong.
- It is immune to ad-blockers by construction, which is the whole point of the feature.
- It cannot be forgotten at a new call site, because there are no call sites. A new timeline
  event type is either mapped or ignored, in one file.

**Alternatives rejected**: UI `track()` calls (the original suggestion, now known to be
strictly worse on every axis above); a database polling job (re-derives what the bus already
pushes, and introduces lag and load for nothing).

---

## R2: Transport is the vendor's own Node client

**Decision**: adopt `posthog-node`.

**Rationale**: Constitution Principle I puts the burden of justification on *building*, not on
adopting, and an analytics transport is exactly the "infra-shaped" plumbing the principle names.
The client provides non-blocking capture, batching, retry with backoff, and a flush on shutdown.
Every one of those we would otherwise write ourselves.

**Alternative rejected**: a hand-rolled `fetch` to the documented capture endpoint, zero new
dependencies. This was genuinely attractive given this repository's strong recent habit of
adding no dependencies, and it is about forty lines. It was rejected because the missing piece is
*flush on shutdown*: a hand-rolled emitter either sends one request per event (wasteful, and
still loses in-flight requests on shutdown) or batches, at which point we have reimplemented a
queue with a drop-on-exit bug. Losing events at shutdown is precisely the undercount this feature
exists to eliminate, so building the thing whose failure mode is the bug is indefensible.

**Note on the supply-chain argument**: spec 092 rejected new dependencies for the CLI, and that
reasoning does not transfer. It applied to a binary installed with elevated trust on customer
machines. This is a server-side dependency in a service that already carries the AWS SDK, Prisma
and Nest.

---

## R3: The pseudonym already exists server-side and must not be derived twice

`apps/core-api/src/onboarding/me.service.ts:71-80` already computes
`lf_<first 16 hex of HMAC-SHA256(ANALYTICS_ID_SALT, 'user:' + userId)>` and returns it on
`GET /me`, which is where the browser gets the value it identifies with.

**Decision**: extract that derivation into one exported function and have both `MeService` and
the new emitter call it. Do not reimplement it.

**Why this matters more than it looks**: if the server derived the pseudonym even slightly
differently (a different prefix, a different slice length, a different message string), the same
human would appear as two people, and every funnel spanning a browser event and a server event
would silently break. Making it one function makes divergence impossible rather than unlikely.

**Absent salt**: `ANALYTICS_ID_SALT` is optional (`libs/config/src/config.schema.ts:265`) and
unset in local development. When unset, `MeService` omits `analyticsId` entirely; the emitter
must behave the same way, which naturally satisfies FR-007.

---

## R4: Who owns which fact (FR-005)

Adding server-side emission alongside existing browser emission creates a double-count risk that
must be settled by a written table, not by care. The rule applied: **the server owns every fact it
can observe; the browser keeps only what the server cannot see.**

| Event | Owner | Why |
|---|---|---|
| `landing.*` (view, section, CTA) | Browser | The server never sees the marketing site |
| `docs.page_viewed` | Browser | Same |
| `warroom.opened` | Browser | Viewing is not a timeline event; the server cannot see a read |
| `postmortem.viewed` | Browser | Same |
| `signin.*` | **Server** (moved) | The login endpoint knows the attempt, the outcome and the reason |
| `signup.*` | **Server** (moved) | Already the source of truth; this is what the invitation path proved |
| `org.created` | **Server** (moved) | Same |
| `incident.created` | **Server** (moved) | Also fixes the hardcoded source and demo flag for free |
| `warroom.message_posted` | **Server** (new) | Timeline event `chat.message` |
| `agent.finding_posted` | **Server** (new) | Timeline event `agent.finding` |
| `widget.rendered` | **Server** (new) | Timeline event `agent.widget.rendered` |
| `incident.resolved` | **Server** (new) | Timeline event `status.changed` |
| `agent_action.approved` | **Server** (moved) | The approval endpoint knows the real dry-run mode |
| `invite.sent` | **Server** (moved) | The endpoint knows the real recipient count |

The browser keeps five events, all of them things only a browser knows. Every moved event is
**deleted** from the browser at the same time it is added to the server, in the same change, so no
window exists in which both fire.

**Enforcement**: the ownership table becomes a machine-readable map, and a structural test asserts
that no event name appears in both the browser canon and the server canon. That is FR-023, and it
mirrors the existing `event-names.spec.ts` which already reads all three copies of the canon from
disk and refuses to let them diverge.

---

## R5: Exactly-once under at-least-once delivery

NATS redelivers on nack, and core-api runs as several replicas, so a naive listener would
double-count.

**Decision**: dedupe on `DomainEvent.id`, which the field's own documentation invites. A bounded
in-process set of recently-seen ids (LRU, a few thousand entries) is sufficient here and requires
no shared store.

**Honest limitation, recorded rather than hidden**: a bounded in-process set does not deduplicate
across replicas or across a restart. A redelivery landing on a *different* replica would be
counted twice. This is accepted because the analytics destination is not the system of record,
the incident timeline is; because at the current volume redelivery is rare; and because the
alternative (a shared dedupe store) is real infrastructure for a metric that tolerates rare
double counts. **If this becomes wrong at volume, the fix is a Redis set, and this paragraph is
the note that says so.**

The `warroom.opened` browser event has its own once-per-session rule (FR-011), enforced by an
in-memory set of incident ids in the tab, which is consistent with the existing memory-only
persistence and therefore adds no storage.

---

## R6: Sign-in belongs on the server, not in the form

The original review suggested three `track()` calls in the login form. Reading
`apps/web/src/features/auth/LoginForm.tsx:76`, the form calls `login()` and receives a result. It
can observe success and failure, but the *reason* for a failure is whatever the API chose to tell
the browser, which feature 045 deliberately makes uninformative: an unknown organization is
byte-identical to a wrong password, precisely so the response cannot be used as an existence
oracle.

So the browser literally cannot record a truthful reason class, and instrumenting it there would
produce a chart whose only failure reason is "rejected".

**Decision**: emit sign-in from the server, where the true reason is known. The recorded reason
classes stay internal and are never returned to the client, so feature 045's indistinguishability
is untouched.

A failed sign-in has no authenticated user, so it is recorded **anonymously**, with no pseudonym
and no email. This is a real limitation: repeated failures by one person cannot be linked
together. Linking them would require recording something derived from the submitted email, which
this feature will not do.

---

## R7: Synthetic records

Seven of the ten organizations present today are demo fixtures or are created twice daily by an
automated onboarding check, so any count of real usage that includes them is wrong (FR-015).

**Decision**: resolve an incident's synthetic-ness from the existing `demo.marked` projection
(feature 036), memoized per incident id in a bounded in-process cache so the listener does not
read the database on every message.

**Alternative rejected**: threading an `isSynthetic` flag through every event payload. That would
change durable product state, and this feature committed to changing none.

---

## R8: Durations are bands, not timestamps

`incident.resolved` carries how long the incident was open. Recording exact open and close times
would let a small population be re-identified by correlation against a public status page or a
customer's own records.

**Decision**: a bounded band (`under_15m`, `under_1h`, `under_4h`, `under_1d`, `over_1d`). The
ended statuses reuse the set already established in `apps/web/src/lib/incidentEnd.ts` rather than
inventing a second opinion about what "ended" means.

---

## R9: Documentation site

`apps/docs/src/App.tsx:31-34` resolves a page from a `ROUTES` map keyed by pathname, with an
index fallback. That key **is** the route pattern, so the correct value to record is available
without any parsing and without ever touching the full address.

**Decision**: copy the marketing site's analytics client and its posture verbatim, including
`persistence: 'memory'`, `autocapture: false`, `disable_session_recording: true`,
`person_profiles: 'identified_only'` and the property denylist that drops `$ip`, `$current_url`
and both referrer properties.

This is what keeps FR-019 and SC-009 true: the published privacy notice describes this posture,
and copying it exactly means the notice stays accurate with no amendment.

---

## R10: What this feature deliberately does not do

- **No migration.** Every fact recorded already exists in the timeline or in the request path.
- **No new timeline event type.** The listener reads; it never appends.
- **No new feature flag.** Emission is already conditional on the salt and the analytics key
  being configured, which is the same posture as today and is off by default locally.
- **No change to the browser's privacy posture**, so the published notice needs no amendment.
