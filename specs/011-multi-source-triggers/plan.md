# Implementation Plan: Multi-Source Triggers (011)

**Branch**: `011-multi-source-triggers` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary
Normalize Datadog/Coralogix/Grafana alerts into one canonical trigger, rank similar past incidents
(deterministic entity/signal/keyword match), and produce approval-gated dry-run paging drafts. Pure-TS
**`libs/triggers`** (normalizers + similarity + page-draft, jest = the gate) + a thin core-api
**`TriggersModule`** (normalize + similar endpoints) reusing feature-009's egress for paging. The LAST
backlog feature — after merge the loop self-stops.

## Constitution Check
- **I** reuses feature-002 proxy shape + feature-009 egress; no new infra. **PASS.**
- **II** read-only credential-proxied adapters; tenant-scoped; untrusted alert content is data. **PASS.**
- **III** stateless normalization + projection. **PASS.**
- **IV** canonical trigger + similarity are reconstructable/projected. **PASS.**
- **V** paging is approval-gated + dry-run (no autonomous page). **PASS.**
- **VI** libs/triggers + core-api TriggersModule. **PASS.**
- **VII** normalizers + similarity + page-draft jest gate. **PASS.**
**No violations.** Guardrail: no real provider/paging creds wired autonomously.

## Project Structure
```text
libs/triggers/src/{index,types,normalize,similarity,page}.ts + test/triggers.spec.ts + configs
apps/core-api/src/triggers/{triggers.service,triggers.controller,triggers.module}.ts
apps/core-api/src/app.module.ts   # register TriggersModule
tsconfig.base.json                # add @landfall/triggers path
```
**Structure Decision**: pure-TS lib (value + gate) + thin Nest module; paging egress reuses @landfall/comms.

## Complexity Tracking
> No Constitution Check violations — section intentionally empty.
