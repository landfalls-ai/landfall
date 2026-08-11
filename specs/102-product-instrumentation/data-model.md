# Data Model: Product Instrumentation

**Feature**: 102-product-instrumentation
**Date**: 2026-08-11

**No database migration. No new table, column, index or timeline event type.** Every entity below
is either a message sent to the analytics destination or a pure function. The only durable product
data this feature touches is data it reads.

---

## 1. The event canon after this feature

Twenty events, each owned by exactly one side (FR-005). Ownership is the mechanism that prevents
double counting, so it is data, not documentation: it lives in `libs/product-analytics/src/ownership.ts`
and is asserted by a test.

### Browser-owned (7)

Facts the server cannot observe.

| Event | Properties | Notes |
|---|---|---|
| `landing.viewed` | `route`, `referrer_host`, `device`, `utm_source?`, `utm_medium?`, `utm_campaign?` | Unchanged |
| `landing.section_viewed` | `section` | Unchanged |
| `landing.cta_clicked` | `cta` | Unchanged |
| `docs.page_viewed` | `route` | **New.** The `ROUTES` key, never the full address |
| `signup.started` | `method` | Intent to submit. The server only ever sees a completed request |
| `warroom.opened` | `is_demo` | **New.** Once per incident per tab session (FR-011) |
| `postmortem.viewed` | `is_demo` | **New.** A read, which leaves no timeline trace |

### Server-owned (13)

| Event | Properties | Source |
|---|---|---|
| `signin.attempted` | `method` | Auth request received |
| `signin.succeeded` | `method` | Auth request granted |
| `signin.failed` | `method`, `reason` | Auth request refused. Anonymous (R6) |
| `signup.completed` | `method` | Registration succeeded |
| `signup.failed` | `method`, `reason` | Registration refused |
| `org.created` | `source` | Organization creation succeeded |
| `incident.created` | `source`, `is_demo` | Incident creation succeeded |
| `incident.resolved` | `duration_band`, `is_demo` | Timeline `status.changed` to an ended status |
| `warroom.message_posted` | `author_kind`, `is_demo` | Timeline `chat.message` |
| `agent.finding_posted` | `is_demo` | Timeline `agent.finding` |
| `widget.rendered` | `is_demo` | Timeline `agent.widget.rendered` |
| `agent_action.approved` | `track`, `dry_run` | Approval endpoint, which knows the real mode |
| `invite.sent` | `count` | Invitation endpoint, which knows the real count |

### Removed (2)

Per FR-017. Both are fired on the same line as `org.created` with a total step count of one, so
each is a synonym carrying no additional information:

- `onboarding.step_completed`
- `onboarding.completed`

`onboarding.step_viewed` and `onboarding.skipped` are **kept** and stay browser-owned: reaching the
organization-creation step, and abandoning it, are distinct facts that `org.created` does not
express.

---

## 2. Property value domains

Every value below is a closed set. An open string is never recorded, which is what makes FR-009
enforceable rather than aspirational.

| Property | Domain |
|---|---|
| `method` | `password`, `magic_link`, `oauth`, `invitation`, `oidc`, `keycloak` |
| `reason` (signin) | `invalid_credentials`, `unknown_organization`, `not_a_member`, `sso_required`, `rate_limited`, `error` |
| `reason` (signup) | `email_taken`, `invalid_input`, `invitation_invalid`, `rate_limited`, `error` |
| `author_kind` | `human`, `agent`, `system` |
| `duration_band` | `under_15m`, `under_1h`, `under_4h`, `under_1d`, `over_1d` |
| `source` (incident) | `manual`, `trigger`, `demo` |
| `source` (org) | `onboarding`, `manual` |
| `track` | `fast-stabilization`, `production-mitigation`, `other` |
| `is_demo`, `dry_run` | boolean |
| `count` | integer |
| `route` | A route pattern from a fixed map, never a live address |
| `device` | `mobile`, `tablet`, `desktop` |

**`reason` classes are internal.** They are recorded on the server and never returned to the
client, so feature 045's deliberate indistinguishability between an unknown organization and a
wrong password is untouched (research R6).

---

## 3. Pseudonymous person identifier

```
lf_<first 16 hex characters of HMAC-SHA256(ANALYTICS_ID_SALT, "user:" + userId)>
```

Extracted from `apps/core-api/src/onboarding/me.service.ts` into
`libs/product-analytics/src/pseudonym.ts` and called from both places. One derivation, so the same
human can never become two people (research R3).

| Condition | Behaviour |
|---|---|
| Salt configured, user known | Event carries the pseudonym |
| Salt configured, no authenticated user (a failed sign-in) | Event is anonymous |
| **Salt not configured** | No pseudonym is derivable, so nothing is emitted at all |

The last row is why FR-007 needs no separate switch: local development and the test suite have no
salt, so the emitter is inert by construction.

---

## 4. Ownership map

```ts
type Owner = 'browser' | 'server';
export const EVENT_OWNER: Record<EventName, Owner>;
```

Two invariants, both asserted by `libs/product-analytics/test/ownership.spec.ts`:

1. Every event in the canon has exactly one owner.
2. No event name appears in both the browser canon and the server canon.

This is the machine-readable form of research R4 and satisfies FR-005 and FR-023.

---

## 5. Property allowlist chokepoint

The browser already routes every property through a runtime allowlist (`EVENT_PROPS`). This
feature gives the server the same chokepoint, in the same shape, in the same library.

```
emit(event, props) -> filter props to EVENT_PROPS[event] -> send
```

A property not on the list for its event is **dropped, not sent and not thrown on**. Dropping is
the correct failure mode: throwing would let a mistake in analytics break a product request, which
FR-006 forbids outright.

---

## 6. Pure functions

Each is I/O-free, clockless where possible, and unit-testable without infrastructure.

| Function | Signature | Purpose |
|---|---|---|
| `derivePseudonym` | `(salt, userId) => string` | The one derivation (§3) |
| `durationBand` | `(openedAt, closedAt) => DurationBand` | Bands an incident's open duration (R8) |
| `isEndedStatus` | `(status) => boolean` | Reuses the vocabulary already in `apps/web/src/lib/incidentEnd.ts` rather than forming a second opinion |
| `mapTimelineEvent` | `(DomainEvent) => ServerEvent \| null` | The whole of the listener's logic, as a pure fold. `null` means "not interesting", which is most events |

`mapTimelineEvent` being pure is deliberate: it makes the entire war-room story testable with a
literal object and no bus, no database and no clock.

---

## 7. Deduplication state

| State | Scope | Bound |
|---|---|---|
| Seen `DomainEvent.id` | One process | LRU, a few thousand entries |
| Synthetic-ness by incident id | One process | LRU, a few thousand entries |
| `warroom.opened` incident ids | One browser tab | Cleared when the tab closes |

All three are in-process and lossy by design. None is a system of record, and losing any of them
costs at most a repeated event. The cross-replica limitation is recorded in research R5, including
what the fix would be if volume makes it matter.
