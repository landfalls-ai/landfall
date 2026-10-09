---
type: resource
title: Checkout API
tags:
  - resource/service
  - resource/assumed
resource_type: service
assumed: true
depends_on:
  - "[[resources/session-cache|Session cache]]"
incidents:
  - "[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]"
  - "[[incidents/Acme 4 Slow checkout after the morning deploy|Acme 4]]"
incident_count: 2
evidence_count: 2
updated: 2026-09-27
landfall_id: "0199c000-0000-7000-8000-0000000000c1"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=resources%2Fcheckout-api.md"
---

# Checkout API

**Type:** service. **Assumed:** known only from incidents so far. Seen in 2 incidents. 2 lessons about it. ^summary

Prices baskets and takes payment.

## Why the brain believes it exists

> p99 latency on checkout-api rose from 180 ms to 4.2 s forty seconds after the 14:02 deploy.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-5|Acme 3, finding 5]], stated 2026-08-20. The finding names the service and its latency.

> The same pattern repeated on the 09:15 deploy: cold pods, hit rate at 5%, checkout latency above 3 s.
>
> From [[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|Acme 4, finding 4]], stated 2026-09-27. The same service, at the next incident.

## Depends on

### [[resources/session-cache|Session cache]]

**Assumed:** known only from incidents so far.

> checkout-api reads every session from session-cache before it prices a basket.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-11|Acme 3, finding 11]], stated 2026-08-20. Checkout reads sessions from the cache on every request.

## Used by

Nothing is recorded that depends on this resource.

## Lessons about it

- [[lessons/Deploys cause checkout latency|Deploys cause checkout latency]] (stability, retired)
- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]] (stability, growing)
