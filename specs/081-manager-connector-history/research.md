# Research: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Feature**: 081 | **Date**: 2026-08-10

Every decision below was made by reading the shipped 042/054 code on `dev`
(`876236b`), not from the specs' descriptions of it.

## D1 — New named capabilities, not parameters on existing ones

**Decision**: Add `list_closed_incidents`, `query_org_memory`, `get_org_memory_summary`
as three new entries in `READ_TOOLS`, rather than adding a `lifecycle` parameter to
`list_incidents` or a `topic` parameter to `get_org_history`.

**Rationale**: The catalog is the connector's contract with *assistants*, and 042's own
design (`tools.ts` header: "Anything not listed here does not exist") treats each
descriptor's description as the primary steering surface. A manager-facing assistant
picks tools by description; "list the currently-ongoing incidents" vs "list past,
already-closed investigations" is a cleaner routing signal than one tool with a mode
switch. It also keeps `list_incidents`' behavior byte-stable for existing sessions
(SC-009) and keeps each tool's bound independently tunable.

**Alternatives considered**: (a) `list_incidents(lifecycle?)` — rejected: changes an
existing contract, worse assistant routing, complicates FR-032's "assume the only
ongoing incident" behavior. (b) One `search_history` mega-tool over incidents+memory —
rejected: conflates two data sources with different bounds and confidence vocabularies;
the ChatGPT `search` alias already provides the merged view where a client demands it.

## D2 — Close time: fold `status.changed` events; no `closedAt` column

**Decision**: `listClosed()` runs two bounded queries — (1) candidate incidents whose
free-text `status` matches a closing value (`contains` filters mirroring
`lifecycleOf`'s vocabulary: closed / resolved, plus archived when requested), ordered
`number desc`, `take` = an over-fetch of the response bound; (2) one
`timelineEvent.findMany({ incidentId: { in: ids }, type: 'status.changed' })` over
those candidates. A **pure fold** (`deriveClosures`) picks each incident's latest
closing transition, yielding `closedAt` + closure note, and the time-window filter and
final bound apply to that folded result.

**Rationale**: `Incident` has no close-time column (verified: `schema.prisma` — only
projected `status`/`severity`/`title`), and adding one is a migration this feature
promised not to need. The timeline is the source of truth (Principle IV); 042 already
derives resolution from `status.changed` inside the brief (`incident-reader.ts`
`resolutionOf`), so this generalizes an existing pattern rather than inventing one. Two
indexed queries keep the "bounded reads" discipline of research D16 in 042.

**Fallback honesty**: an incident whose status says closed but whose timeline lacks a
closing `status.changed` (possible for trigger-created incidents given 040's
title/status folding history) still lists — with `closedAt` absent and the note "close
time not recorded". The window filter treats it as outside any explicit window but
includes it under the default window, so it cannot silently vanish.

**Alternatives considered**: (a) new `closedAt` projection column — rejected:
migration + backfill for a read this infrequent. (b) per-incident bounded timeline
reads in a loop — rejected: N reads where 1 suffices. (c) `MAX(occurredAt)` SQL
aggregate via `$queryRaw` — rejected: Prisma-level `findMany` + pure fold keeps the
logic unit-testable and consistent with every other projection in this module.

## D3 — `archived` is a lifecycle, distinct from `closed`

**Decision**: Extend `IncidentLifecycle` with `'archived'`; `lifecycleOf` checks
`includes('archived')` before its existing branches. Ongoing listing (`'ongoing'`
filter) then excludes archived automatically — the defect fix. The closed listing
excludes archived by default and, with `includeArchived: true`, includes them labeled
`lifecycle: 'archived'`.

**Rationale**: FR-004 requires the guided-demo incident be *distinguishable*, not
hidden entirely. Mapping archived → `'closed'` would present a synthetic demo as a real
past outage in the very listing this feature adds — the same misrepresentation as
today's bug, one list over. The only producers of `archived` today are 036's demo
archive paths (verified: `demo.controller.ts`, `demo-auto-archive.service.ts`), so the
label doubles as an honest "synthetic" marker without needing 036's tag plumbing.

**Ripple check**: `IncidentLifecycle` is consumed in `types.ts` views,
`incident-ref.ts` ranking (ongoing-first — archived ranks with closed, no change
needed), and `brief.ts`. The rank function compares `=== 'ongoing'`, so a fourth value
is inert there. `resolveIncidentReference`'s `omitted` branch filters `=== 'ongoing'`
— archived incidents correctly stop being auto-assumed answers.

## D4 — FR-005 is a regression test, not code

**Decision**: No change to `lookup()`/`resolveIncidentReference`. Add tests pinning:
(a) exact number reference resolves an incident far older than 25-most-recent; (b) a
distinctive title phrase resolves likewise.

**Rationale**: Reading `lookup()` shows `LOOKUP_LIMIT` bounds the *matching* rows —
the `where` clause already narrows by `number` or `title contains` before `take`
applies — so the spec-stage concern ("only reachable within the 25-most-recent
window") is real only for the `omitted` browse case, which the new listing now serves.
Building pagination here would be solving a problem the code doesn't have.

## D5 — Memory reads require an org-wide grant

**Decision**: `query_org_memory` and `get_org_memory_summary` under an incident-scoped
grant return the existing fixed refusal text (`not permitted: this connection is
scoped to one incident`) — same shape family as every other `err()` result, no
existence signal. The dispatcher checks `scope.incidentScope` before touching the
reader. Closed listing under a pinned grant filters through the existing `visible()`
guard: at most the pinned incident appears.

**Rationale**: An incident-scoped credential is 042's mechanism for "this manager may
see exactly one incident" (FR-033). Org memory is by construction cross-incident;
serving even filtered memory through a pinned grant would leak that other incidents
exist (source-incident lists, subject histories). The pinned grant already has the
incident-anchored `get_org_history`, which is exactly the memory view it is entitled
to. Fail closed, reuse the entitlement that exists.

**Alternatives considered**: filtering memory entries to those whose
`sourceIncidentIds` include the pinned incident — rejected: a filtered-empty result vs
refusal becomes an oracle for "does memory about this incident exist", and the
incident-anchored tool already serves the legitimate need.

## D6 — Outcome-first brief via section ordering, not a new tool

**Decision**: `buildManagerBrief` (pure, `brief.ts`) emits an `outcome` block —
`{ lifecycle, closedAt?, how? }` — as the **first** section when
`lifecycle !== 'ongoing'`, sourced from the resolution the reader already extracts
(`resolutionOf`). `fetch` and `get_manager_brief` inherit it with zero dispatcher
change.

**Rationale**: FR-006 says the *existing* brief must lead with the outcome for closed
incidents; a separate `get_postmortem_brief` tool would fork the brief contract and
double the confidence-discipline surface. The brief is already a deterministic
projection assembled field-by-field; ordering is part of its contract and is tested
byte-for-byte in `brief.spec.ts`.

## D7 — `search` alias merges memory matches; `fetch` unchanged

**Decision**: When `MCP_CHATGPT_COMPAT` is on, `search` returns
`{ results: [{ kind: 'incident', ... } | { kind: 'memory', subjectKey, title, confidence }] }`
— incident lookup results (all lifecycles, as today) plus `query_org_memory` matches
for the same query string, each labeled by `kind`. `fetch` stays incident-only: the
outcome-first brief (D6) already makes it correct for closed incidents. Memory matches
in `search` carry no `id` usable with `fetch` — the entry's display comes inline.

**Rationale**: The alias contract (042 research D14) is "nothing beyond the named
capabilities" — both halves of the merged result are verbatim projections of
`lookup`+`query_org_memory`. ChatGPT's connector model requires `search`/`fetch`
specifically, and a manager asking ChatGPT "have we seen this before?" routes through
`search`; without memory in it, Story 2 is dark on that client. `fetch` gaining a
memory-entry mode would need an id vocabulary for entries — new surface for no story.

**Alias-off behavior**: unchanged — unknown capability, byte-identical (FR-017).

## D8 — Enablement posture

**Decision**: No new flag. The three capabilities ship live wherever
`MCP_GATEWAY_ENABLED` already is (dev: true, verified `envs/dev/main.tf`), because
they are strictly read-only, same-scope, same-grant reads — the same risk class the
gateway already serves. `MCP_CHATGPT_COMPAT=true` on dev is an operator rollout step
(quickstart §4), taken deliberately, alongside 042's still-open live client matrix
(its tasks T059–T067 remain 042's runbook; this feature does not discharge them).

**Rationale**: 042's flag gates *the surface existing at all*; a per-capability flag
would be a second enablement mechanism with no distinct risk to gate. The one
externally visible behavior change behind no flag — archived incidents leaving the
ongoing list — is the defect fix itself.
