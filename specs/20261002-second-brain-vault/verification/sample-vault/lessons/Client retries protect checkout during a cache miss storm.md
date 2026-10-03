---
type: lesson
title: Client retries protect checkout during a cache miss storm
tags:
  - lesson/continuity
  - maturity/seedling
lens: continuity
maturity: seedling
status: active
contested: true
incident_count: 1
evidence_count: 1
uses: 0
helped: 0
resource: "[[resources/session-cache|Session cache]]"
incidents:
  - "[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]"
created: 2026-08-20
updated: 2026-09-27
last_confirmed: 2026-08-20
landfall_id: "0199b000-0000-7000-8000-0000000000a2"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=lessons%2FClient+retries+protect+checkout+during+a+cache+miss+storm.md"
---

# Client retries protect checkout during a cache miss storm

Retries on the session cache client keep checkout available while the cache is cold.

> [!warning] Contested
> Another active lesson contradicts or replaces this one. See "Connected to" below.

**Lens:** continuity. **Maturity:** seedling. About [[resources/session-cache|Session cache]].

Rests on 1 incident and 1 finding. Not offered to a later incident yet.

## Why the brain believes this

Checkout kept answering during the first incident, and retries were on.

> Client retries tripled the request rate to session-cache during the first minute.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-9|Acme 3, finding 9]], stated 2026-08-20.

## Connected to

- **contradicted by** [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]]: The canary recovered faster with retries off.

## How it changed

- 2026-08-20: Learned from Acme 3. (Learning pass)

## Used in

Not offered to a later incident yet.
