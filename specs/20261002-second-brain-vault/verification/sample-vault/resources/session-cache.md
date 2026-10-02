---
type: resource
title: Session cache
tags:
  - resource/data_store
  - resource/assumed
resource_type: data_store
assumed: true
used_by:
  - "[[resources/checkout-api|Checkout API]]"
incidents:
  - "[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]"
incident_count: 1
evidence_count: 1
updated: 2026-08-20
landfall_id: "0199c000-0000-7000-8000-0000000000c2"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=resources%2Fsession-cache.md"
---

# Session cache

**Type:** data store. **Assumed:** known only from incidents so far. Seen in 1 incident. 2 lessons about it. ^summary

## Why the brain believes it exists

> Cache hit rate on session-cache fell to 3% while the new pods started with empty local caches.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-8|Acme 3, finding 8]], stated 2026-08-20. The finding names the cache and its hit rate.

## Depends on

Nothing is recorded that this resource depends on.

## Used by

### [[resources/checkout-api|Checkout API]]

**Assumed:** known only from incidents so far.

> checkout-api reads every session from session-cache before it prices a basket.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-11|Acme 3, finding 11]], stated 2026-08-20. Checkout reads sessions from the cache on every request.

## Lessons about it

- [[lessons/Client retries protect checkout during a cache miss storm|Client retries protect checkout during a cache miss storm]] (continuity, seedling)
- [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]] (stability, seedling)
