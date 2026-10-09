---
type: lesson
title: Deploys cause checkout latency
tags:
  - lesson/stability
  - maturity/retired
lens: stability
maturity: retired
status: retired
contested: false
incident_count: 0
evidence_count: 0
uses: 0
helped: 0
resource: "[[resources/checkout-api|Checkout API]]"
created: 2026-07-11
updated: 2026-09-27
landfall_id: "0199b000-0000-7000-8000-0000000000a4"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=lessons%2FDeploys+cause+checkout+latency.md"
---

# Deploys cause checkout latency

Every deploy of checkout-api is followed by a few minutes of slow checkout.

> [!warning] Retired
> This lesson is no longer in force. It stays here so its history is not lost. It was replaced by [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]].

**Lens:** stability. **Maturity:** retired. About [[resources/checkout-api|Checkout API]].

Rests on 0 incidents and 0 findings. Not offered to a later incident yet.

## Why the brain believes this

One incident, read before the cache was looked at.

> Checkout was slow for four minutes after the release.
>
> From Acme 2 (Checkout slow after release), finding 3, stated 2026-07-11. **Withdrawn:** this finding is no longer admitted and no longer counts as support.

## Connected to

- **replaced by** [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]: The later incident showed the cause is cold caches, not the deploy itself.

## How it changed

- 2026-07-11: Learned from Acme 2. (Learning pass)
- 2026-08-01: A finding from Acme 2 it rested on was withdrawn. (Evidence check)
- 2026-09-27: Replaced by a later lesson: The later incident showed the cause is cold caches, not the deploy itself. (Learning pass)

## Used in

Not offered to a later incident yet.
