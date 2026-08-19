# Quickstart: Beacon Core Investigation Loop Hardening

Verification reuses the feature 119/120 local investigation harness — real local
Ollama-backed runs (`qwen3-coder:30b`, the confirmed local default, `CLAUDE.md`), not
mocked assertions. See `specs/119-local-investigation-harness/quickstart.md` for full
environment setup (Postgres/Redis/LocalStack up, `ollama serve`, `pnpm nx serve core-api`).

Concurrency guard from feature 120 is real and enforced — run one harness invocation at a
time (`libs/diagnosis-agent/local-harness/lock.ts`).

## Per-story verification

**Story 1 (resource scoping)**: `pnpm nx run diagnosis-agent:local-harness --
--scenario=db-pool-exhaustion`. Pull the resulting incident's real timeline
(`read_timeline` or the DB) and confirm zero `agent.query`/`agent.query-failed` events
target `cloudfront/*` resources — the same check that surfaced the original defect,
inverted to a pass condition.

**Story 2 (widget retry + hypothesis chart)**: same `db-pool-exhaustion` run. Confirm (a)
a `chart` widget exists whose `resource` matches the metric named in the concluded
`agent.hypothesis.raised` event's `evidence`, and (b) if any `agent.widget.failed` event
exists, it is followed by a subsequent `agent.widget.requested` for the same resource
(a real retry), up to the 3-attempt bound.

**Story 3 (org-memory enforcement)**: run the harness's own org-memory sequence
(`libs/diagnosis-agent/local-harness/checks/org-memory.ts`'s two-investigation flow) 5
times clean. Confirm `query_org_memory` appears in the SECOND investigation's timeline in
all 5 runs (SC-004's 100% bar) — a hard regression check against the 0-of-3 baseline this
feature exists to fix.

**Story 4 (chat signal)**: post a plain, undirected message via `landfall-cli`'s
`post_finding`-adjacent chat path (or the real UI) during an open incident; load the war
room page and confirm the inline "not directed at Beacon" hint renders under that message.
Frontend-only — no timeline/DB assertion applies (Clarifications, 2026-08-19).

**Story 5 (round-trip density measurement)**: run the same scenario twice, once with the
current `query_metric`/log-read params and once with a widened `limit`/window, holding the
model and scenario fixed; compare `agent.query` event counts and whether both runs reach
`agent.run.concluded`. Record the real result in research.md regardless of outcome
(SC-006).

## What "done" means for this feature

Every story's Acceptance Scenarios have a real, recorded pass from an actual local run —
not a unit test alone. Unit tests (Jest for `reaction-policy`/`diagnosis.service`,
`node:test` for `tools.mjs`'s guard logic) cover the deterministic pieces; the harness
covers the parts that only a real model run can prove (Stories 1/2/3/5's actual agent
behavior).
