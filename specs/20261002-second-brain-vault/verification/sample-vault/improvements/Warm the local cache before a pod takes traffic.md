---
type: improvement
title: Warm the local cache before a pod takes traffic
tags:
  - improvement/prevent
  - priority/p1
  - status/open
kind: prevent
priority: p1
status: open
owner: Dana Levi
tracker: "https://tracker.example.com/browse/PLAT-412"
lesson: "[[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]"
incidents:
  - "[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]"
created: 2026-08-20
landfall_id: "0199e000-0000-7000-8000-0000000000e1"
landfall_url: "https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=wiki&page=improvements%2FWarm+the+local+cache+before+a+pod+takes+traffic.md"
---

# Warm the local cache before a pod takes traffic

**Kind:** prevent. **Priority:** p1. **Status:** open. **Owner:** Dana Levi.

Tracked in the team's own tracker: [open the ticket](https://tracker.example.com/browse/PLAT-412).

## Done when

A new pod reports ready only after its cache hit rate passes 80%.

## Where it came from

- Incident: [[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]
- Lesson: [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]

## Status

Recommended on 2026-08-20.

Landfall tracks this improvement. A person carries it out; Landfall never does.
