---
type: lesson
title: Retries make a cache miss storm worse
tags:
  - lesson/stability
  - maturity/seedling
lens: stability
maturity: seedling
status: active
contested: false
incident_count: 1
evidence_count: 1
uses: 0
helped: 0
resource: "[[resources/session-cache|Session cache]]"
incidents:
  - "[[incidents/Acme 4 Slow checkout after the morning deploy|Acme 4]]"
created: 2026-09-27
updated: 2026-09-27
last_confirmed: 2026-09-27
landfall_id: "0199b000-0000-7000-8000-0000000000a3"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=lessons%2FRetries+make+a+cache+miss+storm+worse.md"
---

# Retries make a cache miss storm worse

Client retries multiply the load on a cold session cache and stretch the recovery from seconds to minutes.

**Lens:** stability. **Maturity:** seedling. About [[resources/session-cache|Session cache]].

Rests on 1 incident and 1 finding. Not offered to a later incident yet.

## Why the brain believes this

A canary with retries disabled recovered nine times faster than the fleet.

> With retries disabled on the canary, latency recovered in 20 seconds instead of 3 minutes.
>
> From [[incidents/Acme 4 Slow checkout after the morning deploy#^ev-7|Acme 4, finding 7]], stated 2026-09-27.

## Connected to

- **contradicts** [[lessons/Client retries protect checkout during a cache miss storm|Client retries protect checkout during a cache miss storm]]: The canary recovered faster with retries off.

## How it changed

- 2026-09-27: Learned from Acme 4. (Learning pass)

## Used in

Not offered to a later incident yet.
