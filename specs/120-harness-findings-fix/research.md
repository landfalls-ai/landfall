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
