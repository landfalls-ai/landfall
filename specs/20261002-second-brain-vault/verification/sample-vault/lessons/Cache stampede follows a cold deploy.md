---
type: lesson
title: Cache stampede follows a cold deploy
aliases:
  - Checkout slows down after a deploy
tags:
  - lesson/stability
  - maturity/growing
lens: stability
maturity: growing
status: active
contested: false
incident_count: 2
evidence_count: 3
uses: 1
helped: 1
resource: "[[resources/checkout-api|Checkout API]]"
incidents:
  - "[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]"
  - "[[incidents/Acme 4 Slow checkout after the morning deploy|Acme 4]]"
created: 2026-08-20
updated: 2026-09-27
last_confirmed: 2026-09-27
landfall_id: "0199b000-0000-7000-8000-0000000000a1"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=lessons%2FCache+stampede+follows+a+cold+deploy.md"
---

# Cache stampede follows a cold deploy

A deploy that replaces every checkout-api pod at once starts them with empty caches, and the session cache takes the full read load until they warm up.

**Lens:** stability. **Maturity:** growing. About [[resources/checkout-api|Checkout API]].

Rests on 2 incidents and 3 findings. Offered to 1 later incident: it helped in 1.

## Why the brain believes this

Two deploys five weeks apart showed the same sequence: cold pods, a collapse in cache hit rate, then checkout latency.

> p99 latency on checkout-api rose from 180 ms to 4.2 s forty seconds after the 14:02 deploy.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-5|Acme 3, finding 5]], stated 2026-08-20.

> Cache hit rate on session-cache fell to 3% while the new pods started with empty local caches.
>
> From [[incidents/Acme 3 Checkout errors for EU customers#^ev-8|Acme 3, finding 8]], stated 2026-08-20.

> The same pattern repeated on the 09:15 deploy: cold pods, hit rate at 5%, checkout latency above 3 s.
>
> From [[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|Acme 4, finding 4]], stated 2026-09-27.

## Connected to

- **replaces** [[lessons/Deploys cause checkout latency|Deploys cause checkout latency]]: The later incident showed the cause is cold caches, not the deploy itself.

## How it changed

- 2026-08-20: Learned from Acme 3. (Learning pass)
- 2026-09-27: Refined with what was found in Acme 4. The earlier wording is kept here. (Learning pass)
  - Earlier title: Checkout slows down after a deploy
  - Earlier wording: Checkout latency rises for a few minutes after a deploy.
- 2026-09-27: Supported again by Acme 4. (Learning pass)

## Used in

- [[incidents/Acme 4 Slow checkout after the morning deploy|Acme 4]] on 2026-09-27, offered when the room opened: it helped
