# Activation definition

**Feature**: 102-product-instrumentation (FR-020)
**Status**: proposed by engineering, awaiting the operator's agreement
**Date**: 2026-08-11

One definition, written down, so that every later chart and conversation means the same thing by
"this customer is using Landfall".

---

## The definition

> An organization is **activated** when, within 14 days of its creation, at least one incident in
> it received a message from a person **and** a message or finding from an agent.

## Why this one

Landfall's premise is that people and AI agents share context in one room during an incident. The
definition is therefore the smallest observable event that means the premise happened at least
once. It deliberately requires **both** participants:

- A person posting alone is a chat application.
- An agent posting alone is a cron job nobody read.
- Both, in the same incident, is the product working.

It is also cheap to compute and impossible to argue with, because both halves come from
`actorType` on the timeline, which the system records without anyone choosing to instrument it.

## What it excludes, and why

| Excluded | Reason |
|---|---|
| Demo and seeded incidents | Feature 036 creates one on first organization creation. Counting it would make every organization activated on day one, which would make the number worthless |
| Organizations created by the automated onboarding check | Five of the ten organizations present today are created twice daily by a check and are disposable |
| The operator's own test accounts | Four of the fifteen user rows |

Applied to today's data, this leaves **three real organizations** as candidates, of which the
number actually activated is expected to be small. That is the point: a definition that flatters
the current state is not measuring anything.

## What it deliberately does not require

- **Any particular outcome.** An incident that was investigated and turned out to be nothing still
  counts. Landfall's job is to make the investigation work, not to guarantee findings.
- **Resolution.** Incidents that stay open are still real usage.
- **A second incident.** Repeat usage is a retention question, and conflating retention with
  activation would leave neither measurable.

## The window

14 days from organization creation. Short enough that the number responds within a sensible review
cycle, long enough to survive a customer who signs up on a Friday and has their first real incident
the following week.

## How to reproduce it by hand

For a candidate organization, over its incidents excluding synthetic ones, check whether any single
incident carries both a `warroom.message_posted` with `author_kind` of `human` and either a
`warroom.message_posted` with `author_kind` of `agent` or an `agent.finding_posted`, within 14 days
of `org.created`.

Because every one of those events is server-emitted, the number is not affected by ad-blockers.

## Honest caveat

At four real people this number will be zero, one, two or three. It is not a rate, it does not
support a trend, and it should not be put on a slide as a percentage. Its value today is that it is
**written down and agreed**, so when there are two hundred organizations nobody has to relitigate
what the word means.
