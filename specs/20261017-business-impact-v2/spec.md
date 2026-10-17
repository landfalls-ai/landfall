# Feature Specification: Business impact v2 (levels, timing, evidence, learning)

**Feature Branch**: `20261017-business-impact-v2`
**Created**: 2026-10-17
**Status**: In progress, slice by slice (see tasks.md). Builds on `specs/20261017-business-process-impact/` (shipped default-OFF, PR #2372).
**Input**: Operator request 2026-10-17: research how other platforms (Datadog and the like) handle the business implications of technical incidents, decide what a platform like ours should offer, and enhance the feature as far as possible; continue autonomously. Research: `specs/20261017-business-process-impact/research-competitors.md` (sections 2 and 4 are the source for every slice below).

## The problem

v1 answers one question: which business processes depend on what this incident touches, and has a member said one is actually affected. Managers, support leads and executives ask more than that:

- **How bad is it?** "Checkout is affected" reads the same for one slow card brand as for no payments at all.
- **Since when, and are we past what the business can tolerate?** v1 stores a recovery-time target (RTO) per process and never compares time against it.
- **Is there evidence beyond someone saying so?** Only member reports make a process `observed`.
- **What did we learn?** Nothing records afterwards which predictions were right, so the map never gets better.

Every comparable platform covers some of these (research section 1). None does Landfall's deterministic reverse walk with `observed` and `at-risk` labels; that stays the core.

## Constraints (unchanged from v1, binding on every slice)

- Deterministic: no model call computes impact, levels, windows, clocks or calibration. The manager brief stays a pure projection of state: it never reads a clock, so identical state gives byte-identical output.
- Only established, observed facts reach the forwardable stakeholder paragraph. Everything else is labelled a working theory.
- Tenant isolation as in v1 (FORCE RLS for any new table).
- Default-OFF behind `BUSINESS_IMPACT_ENABLED`; with it off, nothing changes.
- Nothing is sent to anyone without a human approving that send.
- No currency figures unless a customer supplies the number.

## User Scenarios & Testing

### Story 1 - How bad, since when, and the recovery target (Priority: P1) — slice 1

A member in the room reports Checkout as a **partial outage**. A second member reports it as a **full outage**. The room and the brief show Checkout as "Full outage, since 10:02 UTC, recovery target 10:32 UTC". At 10:40 the room says "past the recovery target". When both members say it is **working again**, the impact window closes at that time and the brief says "Working again: Checkout" instead of listing it as affected, and records whether the target was met.

**Acceptance**:
1. Levels are `degraded`, `partial`, `full`; `restored` ends a member's part. The process's level is the worst level among standing reports; `restored` only when every standing report says so. A report made before levels existed shows as affected with no level, never upgraded.
2. The impact window opens at the first event after which a standing report is active, and closes when none is active but at least one says restored. Withdrawing the only report ("I was wrong") erases the window. Breaking again reopens with the original start.
3. The recovery target is window start + the process's RTO. In the room it is judged against the current time; in the brief an open impact shows only absolute times (start, target), and a closed one shows met or breached.
4. The forwardable paragraph names levels ("Checkout (full outage)") and moves restored processes to "Working again: …"; an unestablished entry is never named.
5. A report at the same level twice is one event; a changed level is a new event.

### Story 2 - Evidence from SLOs (Priority: P2) — slice 2

An administrator binds Checkout to the `checkout-availability` SLO. During an incident that SLO crosses a fast-burn threshold, and Checkout becomes `observed` with evidence "error budget burning at 14x", labelled a working theory unless the administrator marked the binding authoritative.

### Story 3 - What the business went through, afterwards (Priority: P2) — slice 3

After resolution, the postmortem has a Business impact section: each process, its worst level, impact duration and whether its recovery target was met, plus which at-risk predictions were never hurt and which harmed processes were never predicted ("unmapped impact"). Links predicted-but-not-hurt across several incidents are proposed to administrators for review; nothing is deleted automatically.

### Story 4 - Catalog sanity without an incident (Priority: P3) — slice 4

Administrators see a warning on a process whose RTO is shorter than a resource it depends on, or whose RTO is outside its tier band.

### Story 5 - One business status view (Priority: P3) — slice 5

A read-only page lists every process with its standing level across all open incidents (worst wins), linking to the rooms. At-risk processes are listed separately and labelled.

### Story 6 - Stakeholder subscriptions (Priority: P3) — slice 6

An administrator subscribes channels to a process. When it becomes established and observed, changes level, or works again, Landfall sends one update per change per channel from the same established facts as the forwardable paragraph. Operator decision 2026-10-17: "Send automatically": the administrator's subscription counts as the approval (constitution v2.3.3). Paging and work-tracker channels can never be subscribed.

## Out of scope

Revenue estimates nobody supplied, a weighted health score (research M8), automatic severity changes (a suggestion at most), catalog import (later phase), auto-deleting links.

## Success Criteria

- **SC-001**: For the same timeline and catalog, the brief's business section is byte-identical across calls (slices 1-3).
- **SC-002**: With the flag off, every existing suite passes unmodified and the room makes no repeated business-impact request.
- **SC-003**: A level, window and recovery outcome round-trip through the real API and Postgres (integration spec).
- **SC-004**: No unestablished process name ever appears in the forwardable paragraph (unit tests per slice).
