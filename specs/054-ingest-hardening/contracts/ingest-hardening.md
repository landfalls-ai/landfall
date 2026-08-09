# Contract: Ingest Hardening Behavior

This is not a new API contract — `POST /triggers/pagerduty` and `POST /triggers/opsgenie` are
owned and specified by #206 and #207 (`specs/052-opsgenie-webhook-ingest/contracts/`) respectively.
This document is the **behavioral contract this story enforces and tests** on top of those routes:
the observable response shape for every rejection class, and the ordering guarantee behind it.

## Rejection response contract

Every one of the following MUST produce a response indistinguishable in **status code and body
shape** from every other rejection in the same class, for a given endpoint:

| Rejection cause | Status class | Example causes sharing this response |
|---|---|---|
| Malformed / unparseable body | 4xx (client error, provider-specific code chosen by #206/#207, held constant across causes in this class) | Not valid JSON; missing required envelope field |
| Unrecognized payload shape | 422 | Body parses but matches neither provider's known shape (mirrors existing CloudWatch/Datadog 422 contract) |
| Invalid / missing signature or secret | 401 (or the provider's chosen unauthenticated status, held constant) | Wrong secret, tampered signature, missing signature header, secret for the wrong org |

**Invariant (FR-002)**: within a rejection class, the response body MUST NOT vary by which
specific check failed. A caller (or attacker) cannot distinguish "your secret is wrong" from
"your secret is for a different org" from "your HMAC didn't verify" — all three return the exact
same 401 body. The real reason is recorded to the audit log only.

## Check-ordering contract (FR-005/FR-006)

For a given request, checks MUST be attempted in this order, and MUST short-circuit (skip all
later checks) on the first failure:

1. Zero-cost structural pre-filter (required header/field presence) — **no I/O**.
2. Body parse + shape validation — **no I/O** beyond reading the already-buffered, size-capped
   body (FR-007).
3. Fail-closed check: is this endpoint configured at all for this org? — **at most one indexed
   lookup**, and only if steps 1-2 passed.
4. Signature / shared-secret verification — **CPU-bound (HMAC), no additional DB read** beyond
   the secret already fetched in step 3.
5. Business logic (open-or-attach, idempotency check against the timeline) — **the only step
   that may issue further database reads/writes**, and only reached after 1-4 all pass.

**Invariant (FR-006)**: a request that fails at step 1 or 2 issues **zero** database queries.
A request that fails at step 4 issues **at most the one** lookup from step 3 and no more.

## Idempotency contract (FR-004)

For a given provider and a given provider-side alert/incident identifier, two structurally
identical (or provider-retried near-identical) authenticated requests MUST result in:
- Exactly one Landfall incident linked to that identifier.
- Exactly one timeline event per distinct real provider-side event (a `Create` webhook and a
  later `Acknowledge` webhook for the same alert are two distinct events and both append; two
  redeliveries of the *same* `Create` webhook append only once).
- No error surfaced to the caller for the second delivery — a redelivery is accepted (2xx) and
  treated as a no-op against existing state, not rejected.

## Size-cap contract (FR-007)

A request body MUST be rejected before being fully buffered into memory once it exceeds a fixed
cap (mirroring feature 040's `MAX_BODY_BYTES = 512 * 1024`, adjusted if #206/#207 chose a
different bound for PD/OG's documented maximum payload size — this story asserts whatever bound
#206/#207 actually set, and calls out in `tasks.md` if that bound is undocumented and needs
one).

### Bounds as shipped

T016 (#432) audited the three public webhook routes against this contract and found the Opsgenie
route had no cap at all — it fell through to the global 12 MB JSON parser, so an unauthenticated
caller could make `core-api` buffer 12 MB of heap per request before its guard read a header. That
was filed as #855 and is now closed; the table below is the current, enforced state.

| Route | Pre-auth bound | Enforced where |
|---|---|---|
| `POST /triggers/pagerduty/:slug` | **512 KB** | `pagerduty-body-limit.ts`'s route-scoped parser, registered ahead of the global 12 MB one in `main.ts`; `MAX_BODY_BYTES = 512 * 1024` in `pagerduty-signature.guard.ts` as the backstop for a body no parser handled |
| `POST /triggers/opsgenie` | **512 KB** | `opsgenie-body-limit.ts`'s route-scoped parser, registered the same way (#855) |
| `POST /triggers/aws-sns` | **512 KB** | `MAX_BODY_BYTES` in `sns-signature.guard.ts` — safe without a route-scoped parser only because SNS posts `text/plain`, which no JSON parser claims |

Two things this table is load-bearing about:

- **The parser is the bound; the guard is the backstop.** Express body parsers are middleware and
  run before any Nest guard, so a guard-side check can refuse bytes it has already paid for but
  cannot un-allocate them. A route whose cap exists only in its guard is not capped in the sense
  FR-007 means.
- **Content type decides whether a route needs its own parser.** A route receiving `text/plain`
  (SNS) is untouched by the global JSON parser and is safe without one; a route receiving
  `application/json` (PagerDuty, Opsgenie) inherits the global 12 MB limit unless it registers its
  own. This is the exact distinction that made the same defect reappear on the Opsgenie route
  after being fixed on the PagerDuty one.

The Opsgenie cap is deliberately the same 512 KB as its siblings rather than a tighter,
Opsgenie-specific bound: `OpsgenieWebhookGuard` reads no body bytes at all, so nothing forces a
floor, but no measured distribution of real Opsgenie action-webhook payload sizes exists to size a
smaller cap against, and a cap set too low fails legitimate deliveries in a way that looks like
Landfall being broken. Recorded here so a later tightening is a decision made against data rather
than a rediscovery.

## Regression contract (FR-010)

The existing `apps/core-api/src/triggers/normalize.ts` CloudWatch (`isCloudWatchAlarm`/
`normalizeCloudWatch`) and Datadog (`isDatadogWebhook`/`normalizeDatadog`) code paths MUST have
**zero diff** attributable to this story, and their existing integration tests MUST pass
unmodified.
