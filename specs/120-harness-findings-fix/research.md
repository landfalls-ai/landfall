# Research addendum: a deeper finding than the plan anticipated

Added mid-implementation (2026-08-19), not in the original plan.md — the concurrency
guard (Phase 1, T001-T004) is real, verified live in both directions (refuses a genuine
concurrent invocation citing its PID; reclaims a stale lock from a killed one). But a
**third verification run**, this time a genuinely clean single invocation with the guard
active and confirmed via `ps` to be the only harness process running
(`cache-stampede`), **still hit the same failure pattern** as the earlier "contended"
runs: `investigation-concluded` timed out at 601673ms, and `chat-reply` failed at
121172ms — both within ~1s of the earlier runs' failure durations.

## What this rules out, and what it doesn't

**Ruled out**: cross-invocation contention (two separate CLI processes competing) as the
*sole* explanation for these two checks' earlier failures — this run had no second
invocation, confirmed by `ps`, yet failed the same way.

**Not yet determined**: whether the real cause is (a) `cache-stampede` genuinely being a
harder scenario for local Qwen3.8 than `db-pool-exhaustion` (which DID succeed once, in
381s, on its very first uncontended run) — two correlated metrics needing the right
causal direction is plausibly more demanding than one; (b) the *sequence* of checks
within one invocation — a full investigation, then a second `diagnose` pass
(`dashboard-live-update`), then a chat turn — cumulatively exhausting the local model's
patience within their individually-generous-looking budgets, since Ollama's `llama-server`
process here runs with `-np 1` (exactly one parallel request slot — confirmed via `ps`),
so any two of the harness's own sequential LLM-consuming calls landing close together in
wall-clock time serialize hard; or (c) both.

## Why this isn't chased further in this pass

Root-causing (b) precisely would need instrumented timing across core-api's own
diagnosis-service internals, well beyond this pass's stated "small, mechanical fix"
scope (plan.md). Distinguishing (a) from (b) needs several more clean single-scenario
runs per scenario — each costing 15-20+ minutes of real wall-clock local-model time — to
build up enough data to tell a scenario-difficulty effect from a within-invocation
sequencing effect.

## Recommendation, not yet actioned

`chat-reply`'s 2-minute budget (spec.md's own Clarified decision, feature 119) may
simply be too tight for local Qwen3.8 immediately following a full investigation +
a second diagnose pass in the same invocation, independent of which scenario ran.
Widening it is a real candidate fix, but changes a value the operator explicitly
clarified once already (feature 119's spec.md Clarifications) — not changed here
without checking in, per that same discipline.

## Update: widening alone didn't fix it — a real, different root cause found

Operator-confirmed: widened `chat-reply` from 2 to 5 minutes. Re-ran `cache-stampede`
clean a third time. Both `investigation-concluded` (600771ms) and `chat-reply` (302014ms,
~100.7% of its new budget — same near-exact-ceiling pattern as the old budget's ~100.6%)
failed again. **This rules out (b) as the root cause of `cache-stampede` specifically** —
pulling the incident's real timeline (43 events) showed the agent genuinely stuck: 6
repeat queries of `deploy/changes`, 14 of generic `cloudwatch/query`, never reaching
`raise_hypothesis`. This is the exact "repeats queries without ever calling hypothesis()"
pathology `withDeadline`/`DIAGNOSIS_RUN_TIMEOUT_MS` exists to catch (and does catch it) —
the real question is why THIS scenario triggers it reliably (3/3) while
`db-pool-exhaustion` converged cleanly on its first attempt. `chat-reply`'s own timeout is
downstream of this: the investigation's in-flight LLM call doesn't appear to release the
single-slot local Ollama server (`llama-server --np 1`, confirmed via `ps`) promptly on
client-side abort, so a chat reply queued behind it inherits the same wait regardless of
its own budget — explaining the "always ~100.6-100.7% of its own budget" pattern at BOTH
budget sizes tried.

**Operator-directed next step**: test whether this is `cache-stampede`'s scenario design
or Qwen3.8's specific capability, using the stronger locally-pulled `qwen3-coder:30b`
(no cloud, no new credentials, no deploy — same LocalStack/local-only setup, only the
`OLLAMA_MODEL` served by the already-running local core-api changed). Real result recorded
here once the run completes, whichever way it goes — not cherry-picked.

## Decisive result: it's model capability, not a defect

`qwen3-coder:30b` (already locally pulled, no download — `ollama list` confirms unchanged
size/mtime) on the exact same scenario, same LocalStack setup, no other change:
`investigation-concluded` **PASS in 81809ms** (vs. 3/3 timeouts at 600s+ on `qwen3.8`) —
converged, reached a real hypothesis. `chat-reply` **PASS in 30297ms** (vs. 2/2 near-exact-
budget failures). `investigator-reads-findings`/`investigator-contribution-visible`/
`dashboard-live-update` all **PASS**. The only failure was `dashboard-widgets-match-scenario`
— an expectation-guess mismatch, corrected below, not a real defect.

This settles the question: `cache-stampede`'s two-metric causal-direction reasoning is
within `qwen3-coder:30b`'s reach and not reliably within `qwen3.8`'s — a genuine,
recorded model-capability limit of the smaller model on this specific scenario shape, not
a harness bug, not a timeout-budget problem, not contention. `cache-stampede.ts`'s
`expectedWidgetKinds` is corrected to the real observed `['logView']` from this converged
run (T007/T008 for this scenario — data-model.md's Scenario entity).

**Open question for the operator, not decided here**: whether the local-harness's (and
local dev's) default model should move to `qwen3-coder:30b` given this evidence, or stay
on `qwen3.8` (the operator's original stated local setup) with scenarios like
`cache-stampede` accepted as "qwen3.8-hard" — a real, informative signal about which
scenario shapes a smaller local model can and can't reliably solve, which is itself
close to the harness's whole purpose.

**Also raised, correctly identified as bigger than this pass's scope**: "query larger
chunks of data per tool call" — i.e., whether Beacon's own core querying/tool-result
density (in `libs/diagnosis-agent`'s tool implementations, used by every deployment —
Bedrock/Claude in production too, not just this harness) contributes to the local model
needing many small round-trips instead of fewer, richer ones. Not attempted in this pass:
that's a change to the product's shared investigation mechanism, not this harness's own
scenarios/checks/lockfile scope (plan.md). Recorded here as a real, worth-tracking
follow-up recommendation for a separate feature, not silently dropped.
