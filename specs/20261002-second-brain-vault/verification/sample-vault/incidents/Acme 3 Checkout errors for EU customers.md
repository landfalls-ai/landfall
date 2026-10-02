---
type: incident
title: "Acme 3: Checkout errors for EU customers"
tags:
  - incident
  - incident/resolved
status: resolved
opened: 2026-08-20
resolved: 2026-08-20
updated: 2026-08-20
landfall_id: "0199a0f0-0000-7000-8000-000000000003"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=incidents%2FAcme+3+Checkout+errors+for+EU+customers.md"
---

# Acme 3: Checkout errors for EU customers

**Status:** resolved. Opened 2026-08-20. Resolved 2026-08-20.

## Learning review

Written by the learning pass on 2026-08-20, from the findings the room admitted.

### How we got here

1. A deploy at 14:02 replaced every checkout-api pod. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-5|finding 5]])
2. The new pods started cold and the session cache took the whole read load. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-8|finding 8]])

### Contributing factors

- The rollout replaced all pods at once. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-5|finding 5]])

### What went well

- The cache hit rate was on a dashboard and was found within ten minutes. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-8|finding 8]])

### Stage durations

| Stage | Duration |
|---|---|
| Acknowledge | 3m |
| Diagnose | 11m |
| Mitigate | 25m |
| Resolve | 55m |

### Lessons

- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]] (stability, new) ([[incidents/Acme 3 Checkout errors for EU customers#^ev-5|finding 5]], [[incidents/Acme 3 Checkout errors for EU customers#^ev-8|finding 8]])
- [[lessons/Client retries protect checkout during a cache miss storm|Client retries protect checkout during a cache miss storm]] (continuity, new) ([[incidents/Acme 3 Checkout errors for EU customers#^ev-9|finding 9]])

### Architecture assumed

- [[resources/checkout-api|Checkout API]] (service, new): Named by the latency finding. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-5|finding 5]])
- [[resources/session-cache|Session cache]] (data store, new): Named by the hit rate finding. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-8|finding 8]])
- [[resources/checkout-api|Checkout API]] depends on [[resources/session-cache|Session cache]] (new): Checkout reads sessions from the cache. ([[incidents/Acme 3 Checkout errors for EU customers#^ev-11|finding 11]])

### Recommendations

- [[improvements/Warm the local cache before a pod takes traffic|Warm the local cache before a pod takes traffic]] (prevent, p1)

## Evidence

Each finding below is quoted as the room admitted it. A lesson cites a finding by its block, for example the link that ends in `#^ev-5`.

> [!quote] Finding 5, stated 2026-08-20 14:05 UTC
> p99 latency on checkout-api rose from 180 ms to 4.2 s forty seconds after the 14:02 deploy.

^ev-5

> [!quote] Finding 8, stated 2026-08-20 14:11 UTC
> Cache hit rate on session-cache fell to 3% while the new pods started with empty local caches.

^ev-8

> [!quote] Finding 9, stated 2026-08-20 14:13 UTC
> Client retries tripled the request rate to session-cache during the first minute.

^ev-9

> [!quote] Finding 11, stated 2026-08-20 14:20 UTC
> checkout-api reads every session from session-cache before it prices a basket.

^ev-11
