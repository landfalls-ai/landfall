---
type: incident
title: "Acme 4: Slow checkout after the morning deploy"
tags:
  - incident
  - incident/resolved
status: resolved
opened: 2026-09-27
resolved: 2026-09-27
updated: 2026-09-27
landfall_id: "0199a0f0-0000-7000-8000-000000000004"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=incidents%2FAcme+4+Slow+checkout+after+the+morning+deploy.md"
---

# Acme 4: Slow checkout after the morning deploy

**Status:** resolved. Opened 2026-09-27. Resolved 2026-09-27.

## Learning review

Written by the learning pass on 2026-09-27, from the findings the room admitted.

### How we got here

1. The morning deploy repeated the cold start seen in the earlier incident. ([[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|finding 4]])

### Contributing factors

- Client retries multiplied the load on the cold cache. ([[incidents/Acme 4 Slow checkout after the morning deploy#^ev-7|finding 7]])

### What went well

- The lesson from the earlier incident was offered when the room opened and pointed at the cache.

### Stage durations

| Stage | Duration |
|---|---|
| Acknowledge | 1m |
| Diagnose | 6m |
| Mitigate | 15m |
| Resolve | 35m |

### Lessons

- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]] (stability, refined) ([[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|finding 4]])
- [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]] (stability, contested) ([[incidents/Acme 4 Slow checkout after the morning deploy#^ev-7|finding 7]])

### Architecture assumed

- [[resources/checkout-api|Checkout API]] (service): Seen again. ([[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|finding 4]])

### Recommendations

- [[improvements/Alert on cache hit rate below 50% for one minute|Alert on cache hit rate below 50% for one minute]] (detect, p2)

## Evidence

Each finding below is quoted as the room admitted it. A lesson cites a finding by its block, for example the link that ends in `#^ev-5`.

> [!quote] Finding 4, stated 2026-09-27 09:21 UTC
> The same pattern repeated on the 09:15 deploy: cold pods, hit rate at 5%, checkout latency above 3 s.

^ev-4

> [!quote] Finding 7, stated 2026-09-27 09:30 UTC
> With retries disabled on the canary, latency recovered in 20 seconds instead of 3 minutes.

^ev-7
