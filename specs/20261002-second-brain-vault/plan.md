# Implementation Plan: the second brain as a vault

**Branch**: `20261002-second-brain-vault` | **Date**: 2026-10-02 | **Spec**: [spec.md](./spec.md)
**Contract**: [contracts/vault.md](./contracts/vault.md) | **Research**: [research.md](./research.md)

## Summary

One pure function renders an organization's second brain as an Obsidian-compatible vault. core-api
assembles the input from the stores the brain already has and serves the result three ways: a zip
download, four read tools and three prompts on the hosted connector, and a Wiki view in the web app.

## The question the operator asked: can the brain BE a vault?

Three options were weighed.

| Option | What it means | Verdict |
|---|---|---|
| A. The vault is the store | Markdown files (or a git repository) per organization are the truth; the product reads and writes files | Not adopted |
| B. The vault is a projection | The store stays as it is; the vault is rendered from it on demand | Adopted |
| C. A mirror kept in step | B, plus a git repository or a sync plugin that keeps a person's Obsidian vault current | Later |

Why not A: the brain is written concurrently by background passes for many organizations at once. It
needs tenant isolation enforced by the database, optimistic concurrency on each belief, an append-only
history per belief, semantic search over embeddings, and joins to incidents and findings. Files give none
of these without rebuilding a database around them, and the constitution makes the event log the truth
(Principle IV). What the "LLM wiki" pattern gets from files (a compounding artifact an agent can read
whole, follow by links and cite) the projection gives too, because the projection is complete and
deterministic. What a person gets from Obsidian (their own notes beside it, the graph, table views) the
download gives. The learning pass is the wiki's "ingest"; the health report is its "lint", by rule.

## Technical Context

**Language/Version**: TypeScript on Node 20; React 18.
**Primary Dependencies**: `fflate` as a direct dependency of core-api for the zip (already in the lockfile
through another package; pure JavaScript, no native code). `marked` (already used) for the page view.
**Storage**: none new. No migration.
**Testing**: Jest unit for the library (determinism, link integrity, file names, no UUID with ids
omitted, YAML validity), service and controller specs, connector catalog specs, React tests, Playwright.
**Constraints**: the connector rejects any result containing a UUID; a zip over the desktop app's 700 KB
transfer limit opens in the browser; the render must stay fast for hundreds of pages (one render per
request behind a short per-tenant cache).

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Obsidian's open formats (Markdown, properties, JSON Canvas, Bases), the Agent Skills format, MCP. One small zip library. |
| II. Security & tenant isolation | PASS | Same guards as the memory routes; the connector's grant, scope and UUID redaction rules are reused; the export writes an audit record; nothing from demo rooms. |
| III. Stateless & N-up safe | PASS | The render is a pure function of stored state; the cache is a per-process optimisation only. |
| IV. Event-sourced truth | PASS | The vault is a projection; the stores stay the truth (see the table above). |
| V. Suggest only | PASS | Read-only everywhere. |
| VI. Monorepo & NestJS | PASS | `libs/brain-vault`, `apps/core-api`, `libs/mcp-gateway`, `libs/org-ui`. |
| VII. Spec-driven, test-backed | PLANNED | See Tests in the contract and tasks. |

**Integration Definition of Done**: the hosted connector is an existing integration that gains tools; its
docs page is updated (connecting an assistant or a coding agent to the second brain, with screenshots of
the Connect dialog). Items 2 and 3 (signal catalog, incident trigger) do not apply to a read surface of
Landfall's own data.

## Design

### Library `libs/brain-vault` (pure)

`renderVault`, `linksOf`, `resolvePath`, `searchVault`, file-name sanitising, YAML frontmatter writing
(quoted links, flat values), the index, the log (from each belief's history and each review's date), the
health report (rules of FR-007), `.base` files, the architecture canvas (layered layout by dependency
depth, assumed items coloured), the five skills, `AGENTS.md`, `Start here.md`, `.obsidian/types.json`.

### core-api

- `MemoryVaultService` in `OrgMemoryModule`: assembles `VaultInput` from `MemoryStore.listAll` plus the
  presenter (batched), tenant-wide links and citations, a new `LearningReviewStore.listComplete(tenantId)`,
  `ArchitectureMapService.getPicture` plus tenant-wide evidence, `ImprovementsService.list('all')` and
  incident display ids and titles. Entry history is read per entry with bounded concurrency. A per-tenant
  cache for 30 seconds: one read of the brain, and each id mode rendered from it when first asked for, with
  the tree response and the zip made once per rendering. Bounded by tenant count and by approximate bytes.
- `MemoryVaultController`: `tree`, `page`, `archive` per the contract; the archive zipped with `fflate`
  and audited as `memory.vault.exported`.
- Connector: four descriptors in `READ_TOOLS`, branches in `dispatchTool`, methods on the `IncidentReader`
  port implemented by delegating to `MemoryVaultService` with `ids: 'omit'`; prompts capability with the
  three skill prompts; the instructions paragraph. The catalog specs and the integration spec that pin
  "exactly thirteen reads" are updated to seventeen.

### Interface

- API client functions for `tree`, `page`, `archive` in `libs/org-ui/src/api`, with Edge allowlist rows.
- `WikiView` as a fifth view of the Company second brain: page tree by folder with a filter; page view
  with a properties table, the body rendered from Markdown with wiki links, callouts and block targets;
  right rail with backlinks (with context), outgoing links and a local graph (depth 1, the page in the
  centre); a quick switcher (Ctrl or Cmd K inside the view). The address carries `view=wiki&page=<path>`.
- "Open wiki page" on a lesson in the List, Map and why panel; "Why" on a lesson's wiki page.
- A "Download for Obsidian" action and a "Connect" dialog in the toolbar: the connector address, steps for
  an assistant and for a coding agent, and what the client will be able to do.
- Docs: the connector page gains the second brain section; the organization memory architecture page
  describes the vault.

## Risks

- A lesson title change renames its file. Inside Landfall the old address still answers with the lesson
  (`resolvePath`, by the earlier title as written or as the file name it had). In a downloaded vault
  Obsidian's `aliases` do NOT keep a written link working: they feed search and link completion only, and
  `[[lessons/Old title]]` in a person's note would be unresolved after the next download. So the vault also
  writes a one-line redirect page at each earlier name, which that link opens and which links to the
  lesson. What still breaks: a link to an earlier name that another page has since taken (it opens that
  page), and a link to an earlier name that carried a ` (2)` suffix (no redirect page can be named for it).
- People editing generated files in a downloaded vault lose those edits on the next download; the schema
  file and the `notes/` folder say so.
- Clients differ: prompts and resources are not supported everywhere, so the tools carry everything.
- The health report is rules only; a model-based consolidation pass is a later phase.
