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

## What "unchanged" means — the actual tool surface at pin `6d8c3ba`

Anchored to a real enumeration rather than an assumption, read from
`internal/tools/tools.go` at pin `6d8c3ba66d5b96c0c6f0d0f0866ac94f8c9d6e8c`. **The surface is
mode-dependent, which matters: "the Minimum tier's tools" is not one list.**

**Direct mode** (`acc == nil` — no background bridge) — **15 tools**, the 14-entry base literal
(`tools.go:129`) plus `record_activity`, which is appended *only* in this mode (`:303`):

`join_war_room`, `get_updates`, `get_brief`, `read_timeline`, `search_context`, `post_finding`,
`note`, `post_widget`, `upload_artifact`, `propose_action`, `flag_context`, `corroborate_claim`,
`contest_claim`, `stage_claim`, `record_activity`.

**Bridge mode** (`acc != nil`) — **8 tools**. Seven publish/vetting verbs are filtered out
(`movedToWorker` at `:323-326`: `post_finding`, `note`, `post_widget`, `stage_claim`,
`corroborate_claim`, `contest_claim`, `flag_context`) because a background worker classifies and
publishes on the responder's behalf; `record_activity` is never added; and one fire-and-forget verb
is appended (`:338`):

`join_war_room`, `get_updates`, `get_brief`, `read_timeline`, `search_context`, `upload_artifact`,
`propose_action`, `share_with_room`.

**Union across both modes: 16 distinct tool names.** Two consequences for this feature: (1) "the
Minimum tier is unchanged" now means *these* lists, byte-for-byte, and a diff against them is the
regression check; (2) a design that reasons about "what the Minimum tier can do" must say which mode
it means — bridge mode has **no** direct vetting or publish verb at all, which is the tier's real
capability ceiling for US4.

**Also note: the CLI is Go, not Node** — commit `5e698b4` deleted the Node implementation — while
`EDGE_AGENT_INTEGRATION.md` and `CLAUDE.md` still describe the Node CLI. Any reading that assumes
`.mjs` sources is planning against a deleted implementation (research.md R9's reuse list did exactly
this and has been corrected). Both documents should be corrected; that is out of scope here and is
tracked as a docs task.
