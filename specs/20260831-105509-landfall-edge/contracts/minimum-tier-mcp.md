# Contract: Minimum tier MCP — UNCHANGED

**Feature**: `20260831-105509-landfall-edge` | **Applies to**: FR-032, and Appendix A1's Minimum row.

## The contract is: there is no change

The Minimum attach tier is satisfied by **`landfall-cli`'s existing stdio-MCP tool server, exactly as
it ships today**. This document exists so that "no change" is a recorded, reviewable decision rather
than an omission someone later reads as an oversight.

- **spec.md:13** — "the existing `landfall` CLI is kept as-is and continues to serve its current
  stdio-MCP role — it becomes this spec's Minimum attach tier, unmodified."
- **FR-032** — "The lowest (Minimum) tier MUST be satisfied by the existing `landfall` CLI's current
  stdio-MCP tool server, unmodified — **not a reimplementation**."
- **spec.md:420** — "Only the Full and Default tiers are new build for this spec."

## What this feature must NOT do

| Prohibited | Why |
|---|---|
| Add, remove or rename an MCP tool in `landfall-cli` | FR-032 says unmodified. A tool-surface change is a separate PR in `landfalls-ai/landfall-cli`, sequenced after the monorepo side lands — the two-PR rhythm every CLI-touching feature since 050 has used. |
| Change an existing tool's arguments, result shape or error semantics | Same. The CLI's own 358-case suite is the parity bar for that repo, not this one. |
| Change the CLI's hook registration, install/uninstall behaviour, or config-merge markers | FR-044/FR-045 belong to **Edge's** journal (`data-model.md` §11), not to the CLI's. |
| Route Edge's traffic through the CLI, or have Edge supervise/spawn `landfall serve` | Two separate tools that coexist. Edge holds its own edge session and its own connection. |
| Share a local state directory with the CLI | The CLI's spool "assumes a single owner per file and takes no cross-process lock." Two writers to one directory is a bug. Edge gets its own path, and the separation is asserted by a test. |

## What Edge may rely on from the Minimum tier

Only that it continues to work as it does today, standalone, with no Edge present:

- an investigator with **only** the CLI installed still gets a working pull-based tool surface;
- an investigator with both installed gets the CLI's behaviour unchanged, plus whatever tier Edge
  attaches at;
- if Edge fails entirely, the CLI keeps working — which is one of the two mechanisms behind SC-012
  ("if Landfall fails entirely, 100% of investigators can continue using their AI harness normally"),
  the other being Edge's own daemon/panel process split.

## The coexistence hazard that IS in scope

Both tools may register with the same harness. `landfall-cli` derives "is this registration ours?"
from a compiled-in constant plus a compiled-in list of superseded forms (feature 049's model); Edge
uses a versioned marker plus a persisted change journal, because an uninstall run by a **newer** Edge
must reverse what an **older** Edge wrote — a case the CLI's single-frozen-entry model does not cover.

**Two implementations of "is this entry ours?" can drift**, and a divergent marker means one tool's
uninstall can strand or clobber the other's entry. Therefore:

- the marker format and entry shape need a **shared, versioned, written contract**, even though the
  code is necessarily duplicated across a Go repo and a TypeScript repo;
- Edge's uninstall must classify a CLI-owned entry as `conflict` → **`left-in-place`**, never
  `removed`, following the same "never overwritten, never deleted, never duplicated" rule feature 049
  already applies to a hand-edited entry;
- SC-010's verification harness must run with the CLI **installed**, not only on a clean machine,
  or the interaction goes untested.

Writing that shared contract is the only Minimum-tier-adjacent work this feature owns. It changes
nothing in the CLI.

## What "unchanged" means — the actual tool surface at pin `5a04cc9`

Anchored to a real enumeration rather than an assumption, read from
`internal/tools/tools.go` at pin `5a04cc963ea8c5195061df5015eb80f83311237a`. **The surface is
mode-dependent, which matters: "the Minimum tier's tools" is not one list.**

> **Re-pinned 2026-09-07** (`20260907-cli-pin-drift-fix`): this document originally anchored to
> pin `6d8c3ba6` (2026-08-31), the CLI's tip when THIS feature shipped. That pin does not mean the
> CLI stopped changing — it is a snapshot of "unchanged by this feature," not a claim that no later
> feature touches the CLI. Two since have, each in its own CLI-side PR per the two-PR rhythm
> (CLAUDE.md): `describe_widget_types` (monorepo feature 20260904-130050) and
> `get_signal_catalog`/`query_signals` (monorepo feature 20260906-204144-data-source-sdk,
> `landfall-cli#12`). The counts and lists below are re-derived against the current pin; the
> executable version of this enumeration is `apps/edge/test/fixtures/minimum-tier-tool-surface.json`,
> which the Edge Minimum-tier suites actually diff against — this section is the human-readable
> mirror of that fixture, not a separate source of truth.
>
> **Re-pinned again 2026-09-13** (`20260913-harness-read-artifact`): `read_artifact`
> (`landfall-cli#14`) joined the base literal. It is a read, present in both modes.
>
> **Re-pinned again 2026-09-20** (`20260920-132909-agent-corroboration-toolerror-gate`):
> `landfall-cli#15` (every read names the agent instance) and `#16` (`share_with_room` gains an
> optional `sourceQueryFailed` self-report) both landed since. Neither adds, removes, or renames a
> tool — the counts and lists below are unchanged from the 2026-09-13 recording; only the pin
> moved.

**Direct mode** (`acc == nil` — no background bridge) — **19 tools**, the 17-entry base literal
(`tools.go:145`) plus `record_activity`, which is appended *only* in this mode (`:365-374`), plus
`describe_widget_types`, appended in both modes (`:376-387`):

`join_war_room`, `get_updates`, `get_brief`, `read_timeline`, `search_context`, `post_finding`,
`note`, `post_widget`, `upload_artifact`, `get_signal_catalog`, `query_signals`, `read_artifact`,
`propose_action`, `flag_context`, `corroborate_claim`, `contest_claim`, `stage_claim`,
`record_activity`, `describe_widget_types`.

**Bridge mode** (`acc != nil`) — **12 tools**. Seven publish/vetting verbs are filtered out
(`movedToWorker` at `:399-403`: `post_finding`, `note`, `post_widget`, `stage_claim`,
`corroborate_claim`, `contest_claim`, `flag_context`) because a background worker classifies and
publishes on the responder's behalf; `record_activity` is never added; `describe_widget_types` is
appended in both modes; and one fire-and-forget verb is appended last (`:413-434`):

`join_war_room`, `get_updates`, `get_brief`, `read_timeline`, `search_context`, `upload_artifact`,
`get_signal_catalog`, `query_signals`, `read_artifact`, `propose_action`, `describe_widget_types`,
`share_with_room`.

Note that `get_signal_catalog`/`query_signals`/`read_artifact` are **not** in `movedToWorker` and
appear in both lists identically — they are reads, not room-writes, so bridge mode's capability ceiling (below)
does not apply to them.

**Union across both modes: 20 distinct tool names.** Two consequences for this feature: (1) "the
Minimum tier is unchanged" now means *these* lists, byte-for-byte, and a diff against them is the
regression check; (2) a design that reasons about "what the Minimum tier can do" must say which mode
it means — bridge mode has **no** direct vetting or publish verb at all, which is the tier's real
capability ceiling for US4.

**Also note: the CLI is Go, not Node** — commit `5e698b4` deleted the Node implementation — while
`EDGE_AGENT_INTEGRATION.md` and `CLAUDE.md` still describe the Node CLI. Any reading that assumes
`.mjs` sources is planning against a deleted implementation (research.md R9's reuse list did exactly
this and has been corrected). Both documents should be corrected; that is out of scope here and is
tracked as a docs task.
