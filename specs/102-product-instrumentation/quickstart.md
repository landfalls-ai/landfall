# Quickstart: verifying Product Instrumentation

**Feature**: 102-product-instrumentation

How to check each success criterion by hand. Several require a live environment and the operator's
credentials; those are marked and are not claimed as done by the implementation.

---

## Prerequisites

```bash
pnpm install
pnpm dev:up
pnpm nx run persistence:db:generate
```

With `ANALYTICS_ID_SALT` unset (the local default) the emitter is inert, which is itself the check
for FR-007: everything below still works, and nothing is sent.

To exercise emission locally, set `ANALYTICS_ID_SALT` and a project key in your environment. Use a
throwaway project, never the live one.

---

## SC-001: sign-in visibility

1. Attempt a sign-in with valid credentials, then three with an invalid password, then one against
   an organization that does not exist.
2. On the saved review surface, read attempts, successes and the failure breakdown.

**Passes when** the counts match what you did and the failure reasons distinguish a wrong password
from an unknown organization.

**Also check** the response bodies the browser received for the last two cases are byte-identical.
The reason class is internal; if it reached the client, feature 045's non-enumeration property
would be broken and this feature would have caused it.

---

## SC-002: correct under ad-blockers, and not double counted

1. Enable an ad-blocker, or block the analytics host in devtools.
2. Register a new account and create an incident.
3. Confirm both events arrived.
4. Disable the blocker and repeat with a second account.
5. Confirm the second account produced **one** of each event, not two.

**Passes when** blocked and unblocked runs each produce exactly one record per action.

Step 5 is the important one. It is the failure this feature introduces if the ownership table is
not honoured.

---

## SC-003: the war room is observable

Run one incident end to end: create it, post a message as a person, let an agent post a finding,
then resolve it.

**Passes when** the recorded sequence shows the incident created, a message with `author_kind` of
`human`, an agent finding, and a resolution carrying a duration band.

**Note** that no UI code was changed to make this work. The events come from the timeline. A good
way to confirm that is to perform the same actions through the API with no browser open at all and
see the same records.

---

## SC-004: no property is a constant

Query each event's distinct property values over a representative period.

**Passes when** every property takes at least two distinct values, or has been removed.

**Known one-sided properties**, recorded rather than deleted because each is
truthful and it is the population that is skewed:

- `invite.sent.count` is always 1. The invitation endpoint structurally invites
  one address at a time, so 1 is the true value, not a placeholder. It starts
  varying the day a bulk-invite endpoint exists.
- `agent_action.approved.dry_run` is always true, because live execution is not
  enabled in any environment. It is now read from configuration rather than
  written as a literal, so it will flip on its own when that changes.

When a new one-sided property appears, add it to that list rather than deleting the property, and
say why it is truthful. A property that is one-sided because the world is one-sided is fine; a
property that is one-sided because a call site wrote a literal is the defect FR-016 forbids.

---

## SC-005: real usage separable from demo

Produce a count of incidents with and without synthetic records.

**Passes when** the two numbers differ. Today roughly seven of ten organizations are demo or
automation, so a filtered count that equals the unfiltered one means the marking is not working.

---

## SC-006: nothing personal is sent

**This one must be done by looking, not by reasoning.**

1. Capture a live sample of at least fifty events from a throwaway project.
2. Search the raw payloads for: any `@`, the display name of a known test user, a known
   organization slug, a known incident title.

**Passes when** none of them appear anywhere, including in property names.

Reading the allowlist code and concluding it must be fine is not this check. The whole reason the
criterion is worded this way is that the server, unlike the browser, has every one of those values
within reach.

---

## SC-007: the product is unaffected when analytics is down

1. Point the analytics host at a black hole (an unroutable address, not a fast connection refusal).
2. Sign in, create an incident, post messages, resolve it.

**Passes when** every request succeeds and no added latency is perceptible.

Use an unroutable address rather than a closed port on purpose: a refused connection fails in
milliseconds and would pass a broken implementation. A black hole is what exposes a missing timeout
or a mistaken `await`.

---

## SC-008: the activation definition reproduces

Read `activation.md`, then compute the number by hand for one known organization from its recorded
events.

**Passes when** the hand-computed number matches the definition's own description. At this
population expect a very small number, possibly zero. Zero is a valid result and is not a failure
of this check.

---

## SC-009: the privacy notice is still accurate

Re-read `docs.landfalls.ai/privacy` against what this feature now sends.

**Passes when** no sentence in it has become false.

Specifically confirm: the documentation site still writes nothing to the visitor's device, and the
analytics processor still receives pseudonymous events only. If either changed, the notice must be
updated in the same change, and the counsel briefing pack updated with it.

---

## Operator-gated

These need the operator's credentials and a live environment. They are **not** discharged by the
implementation.

- [ ] Configure the analytics key for the live environment so server emission is active there
- [ ] Run `libs/product-analytics/scripts/create-dashboards.mjs` with a PostHog personal API key (the phc_ key in the bundles is write-only ingestion and cannot do this)
- [ ] Capture and inspect the live sample for SC-006
- [ ] Agree or amend the activation definition in `activation.md` (FR-020 proposes; it does not decide)
