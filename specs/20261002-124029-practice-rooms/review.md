# Senior design review of plan.md (2026-10-02)

An independent architect pass read the live source for every mechanism in `plan.md`. Its findings
override the plan where they differ. v1 is rescoped accordingly (section "v1" below).

## Findings

1. `TriggersService.ingest` is private and has no paging switch (`triggers.service.ts:1003`). Nothing
   pages at ingest; paging is a human action through comms. The public `ingestAutomated` would let a
   maintenance window swallow the demo. Add a public `ingestPractice`.
2. `demo.marked` gates only org metrics (`libs/org-metrics/src/exclusion.ts:27`) and analytics
   (`analytics/incident-analytics.listener.ts:133`). Ungated today: memory extraction, `similar()`
   (`multi-source.service.ts:33`), resolved email (`incidents.service.ts:538,615`), comms
   (`comms.service.ts:129,423`). Channel mirror, Buzz posts and pages all egress through `comms.send`,
   so one comms gate covers them.
3. Reuse `demo.marked` with `payload.practice` instead of a new `practice.marked`, and narrow the three
   readers that treat any marker as the 036 guided demo: `diagnosis.controller.ts:77-91` (refuses a
   manual investigation start), `demo-auto-archive.service.ts:52` (archives when a fix is recorded as
   applied), `demo-seed.service.ts:158` (`GET /demo` adopts the room so `DemoWizard` mounts).
4. Any member or agent can post `demo.marked` today: `SERVER_ONLY_EVENT_TYPES`
   (`libs/contracts/src/dto/incidents.ts:147`) must gain `demo.marked` and `selfmon.marked`.
5. The 036 demo avoids ambiguity by seeding nothing when any AWS connection exists
   (`demo-seed.service.ts:118`). A second org-level connection would make unnamed reads ambiguous
   (`libs/integrations/src/connection-resolver.ts:82`). D3's premise holds.
6. D3 as written is too invasive at render: the widget render path carries no incident id. Use three
   rules instead. R1: `ConfigStore.list(tenantId)` returns unscoped rows only. R2: an unnamed read that
   carries an incident id resolves to that incident's scoped row. R3: a named connection id resolves
   scoped rows too, so widget render is unchanged. R3 gives up: a member of the same organization who
   learns the id could read their own demo sandbox from another room. Accepted.
7. Resolver results are cached 60 s with in-process invalidation only, so the scoped connection must
   exist the instant the incident does: create it before the incident with a placeholder scope and
   re-point it inside the incident's creation transaction (`afterCreate`).
8. `configure()` publishes `integration.connected` for AWS, which would trigger an architecture mapping
   pass; a scoped connection must skip the publish.
9. Endpoint and key claims are correct: the endpoint must be public https; `accessKeyId` is a plain
   field, so a per-run 12-digit key stores the same way.
10. The web room URL is `/?warroom=1&slug=…&incident=…`, not the trigger's `workspaceUrl`.
11. Agent join links are single use, 15 minutes, bound to the minter (`edge-share.service.ts:28,78`).
    Each investigator mints their own with the existing share-link route.
12. A 404 as the feature probe repeats a recorded console-noise bug; use a 200 status route.
13. Every function under `libs/org-ui/src/api` needs an Edge proxy row; keep the practice client in
    `apps/web` and add a host seam so Edge shows no button.
14. Library gaps: `practice` is not exported; no catalog; no alert payload, level or kind on the
    scenario; no wrapper for the web-edge engine, which uses fixed bucket names shared with 036;
    cascade cleanup never releases its elastic IPs; `cascade.ts` has no test.
15. Confirmed fine: 6-field cron (`buzz-delivery-sweep.service.ts:23`), migration 0069 is free,
    core-api already bundles `@landfall/simulation`.

## v1

Ships: the Demo button and catalog on the Incidents page; the full catalog as cards, two of them
playable (`everything-is-red` on the cascade engine and `one-bad-value` on the web-edge engine); a real
room opened by a CloudWatch-shaped alert with Beacon started; a room-scoped sandbox connection; a guide
card in the room (briefing, guided steps for the easy scenario, hints, sandbox access, agent link, vitals,
debrief once solved, End); containment; the tick job; idle and age end; the env switch.

Deferred: the sandbox console, milestones from room events, per-member completion, the five further
playable scenarios, alert shapes other than CloudWatch, the docs page, Edge.

## Decisions on the open risks

- Start is asynchronous: `POST runs` returns the run as `preparing`; the page polls `status`. A run stuck
  in `preparing` for two minutes is failed and cleaned by the tick job.
- `PRACTICE_MAX_CONCURRENT` defaults to 1.
- `PRACTICE_ENGINE_ENDPOINT_URL` falls back to the public sandbox URL when unset.
- R3 exposure accepted (finding 6).
- The organization-memory skip for demo rooms is implemented in the second brain feature
  (`specs/20261002-second-brain-learning-cycle`), which rewrites that service; this branch does not
  touch `apps/core-api/src/org-memory/`.
