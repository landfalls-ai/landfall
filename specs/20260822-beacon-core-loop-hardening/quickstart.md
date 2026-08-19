# Quickstart: Beacon Core Investigation Loop Hardening

**Revised 2026-08-20** per senior design review corrections: Story 1 has no verification
step this pass (deferred); event-type/tool-name errors fixed (N3/N4); Story 3's
verification now uses the new narration event rather than an event that never existed.

Verification reuses the feature 119/120 local investigation harness — real local
Ollama-backed runs (`qwen3-coder:30b`, the confirmed local default, `CLAUDE.md`), not
mocked assertions. See `specs/119-local-investigation-harness/quickstart.md` for full
environment setup (Postgres/Redis/LocalStack up, `ollama serve`, `pnpm nx serve core-api`).

Concurrency guard from feature 120 is real and enforced — run one harness invocation at a
time (`libs/diagnosis-agent/local-harness/lock.ts`).

## Per-story verification

**Story 1**: deferred this pass — no verification step. Its problem remains real and
observable (query `cloudfront/*` resources appearing in a non-CloudFront scenario's
timeline) but fixing it is out of this pass's scope; see spec.md's Clarifications
(2026-08-20).

**Story 2 (widget resolution + retry)**: `pnpm nx run diagnosis-agent:local-harness --
--scenario=db-pool-exhaustion`. Pull the resulting incident's real timeline and confirm
(a) a `chart` widget exists whose `resource` matches the metric named in the concluded
`agent.hypothesis.raised` event's `evidence` — this is the real regression test for the
scenario that originally motivated this story, since before the widget-resolver widening
(research.md R2a) this metric had no possible rendering path at all; (b) if any
`agent.widget.failed` event exists with `stage` other than `'scope'`, it is followed by a
subsequent `agent.widget.requested` for the same resource with a genuinely different
`widgetType`/`transform` (a real retry, not a repeat), up to the 3-attempt bound; (c) a
`stage: 'scope'` failure is NOT retried (research.md R2a/data-model.md).

**Story 3 (org-memory enforcement)**: run the harness's own org-memory sequence
(`libs/diagnosis-agent/local-harness/checks/org-memory.ts`'s two-investigation flow) 5
times clean. Confirm the SECOND investigation's timeline in all 5 runs shows the new
org-memory-consultation narration event (research.md R3's added narration — a real,
concrete event this time, correcting the original quickstart's plan to look for
`query_org_memory` itself appearing in the timeline, which it never does even today) in
100% of runs — a hard regression check against the 0-of-3 baseline this feature exists to
fix. Also confirm at least one run exercises the self-satisfying fallback path directly
(force it by using a scenario/topic where the model is known not to call
`query_org_memory` itself) to prove the guard's own fallback works, not only the common
case where the model complies voluntarily.

**Story 4 (chat signal)**: post a plain, undirected, human-authored `chat.message` via the
real UI (or `landfall-cli`'s chat-posting path, not `post_finding` — corrected from the
original quickstart, which named the wrong tool: `post_finding` produces `agent.finding`,
a different event type entirely) during an open incident. Load the war room page as a
DIFFERENT viewer (not the sender) and confirm the inline "not directed at Beacon" hint
renders under that message (room-visible, corrected from the original sender-only plan —
spec.md Clarifications, 2026-08-20). Separately, verify the hint does NOT render on a
resolved/closed/archived incident's chat, and does NOT render under an agent-authored
`chat.message` if one exists in the fixture data.

**Story 5 (round-trip density measurement)**: run the same scenario twice, once with the
current `query_metric`/log-read params and once with a widened `limit`/window, holding the
model and scenario fixed; compare `agent.query` event counts and whether both runs reach
`agent.run.concluded`. Record the real result in research.md regardless of outcome
(SC-006).

## What "done" means for this feature

Every implemented story's (2-5) Acceptance Scenarios have a real, recorded pass from an
actual local run — not a unit test alone. Unit tests (Jest for
`diagnosis.service`/`dashboards`/`messageRenderers.test.tsx`, `node:test` for `tools.mjs`'s
guard logic — mind the tool-array positional-destructuring convention and the `FORBIDDEN`
description-wording test, research.md S8) cover the deterministic pieces; the harness
covers the parts that only a real model run can prove (Stories 2/3/5's actual agent
behavior). Story 1 remains an open, recorded finding — not "done," explicitly deferred.
