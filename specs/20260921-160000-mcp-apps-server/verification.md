# Verification: Landfall's tools render as MCP Apps (2026-09-21)

Branch `20260921-160000-mcp-apps-server`, worktree `.claude/worktrees/widget-review`, on `dev`
`d41f6de4` (phases 1 to 4 of the widget review merged).

## Read this section first

**No test in this repository can tell whether a real host renders the frame.** That is not a gap in
the suite, it is a property of the thing being built: the connector speaks to somebody else's
client, and the two failures most likely to ship are invisible from here.

| Failure | What it looks like | What would catch it |
|---|---|---|
| The server does not declare the UI extension | Every test passes; no host ever renders anything | A live host |
| A resource handler registered without its capability | Every connector request 500s, including ordinary tool calls | A live host, or an integration test with a real transport |

Both are implemented and asserted structurally below, and both are **owed a live check**. See "Owed".

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/mcp-gateway` | 311 tests green. New: `serialize-tool-meta.spec.ts` (4) and `ui-fallback.spec.ts` (5). |
| `apps/core-api` | green, including `mcp-app-document.spec.ts` (5) and the 8 existing MCP suites. |
| `libs/widget-catalog` | 63 green after the projection was lifted into it. |
| `libs/warroom-ui` | green after re-pointing at the lifted fold, plus `bridge.test.ts` (8). |
| `apps/edge` | `proxy-allowlist.spec.ts` passes; this feature adds no `libs/warroom-ui/src/api` function. |
| `tsc --noEmit` | clean across mcp-gateway, core-api, widget-catalog, warroom-ui, web, contracts and edge. |

The built document: **252 KB**, against a 400 KB bound.

## What the two reviews changed, and what each would have cost

The origin review's §7 was wrong on five points and my own first plan on six more. Every one was a
way to ship a green build that did nothing or did harm.

| Finding | Had it shipped |
|---|---|
| Server must **declare** `extensions['io.modelcontextprotocol/ui']` | The feature silently does nothing. Every test passes. |
| `capabilities.resources` must be declared alongside the handlers | **Every connector request 500s**, including tool calls unrelated to this feature. |
| A fold alone renders empty charts | The chart the feature exists to show is a blank frame. |
| The payload must not skip the redaction gate | The one payload carrying chart series, log lines, entity keys and provenance becomes the only thing in the connector to skip redaction. |
| `ui/open-link` is egress | A card's agent-derived URL asks somebody's chat client to open an attacker's address with incident text. |
| Lift the projection, don't duplicate it | A second canvas fold drifting from the first, which this repo already has a live example of. |
| Fold pins too | The connector shows a different canvas from the war room while claiming to show the same one. |

## Defects found during implementation

1. **The document called `fetch()`.** Vite's module-preload polyfill fetches preloaded chunks, and
   the document's entire promise is that it makes no network request. With one inlined chunk there
   was nothing to preload. Caught by the build-time assertion, which is why that assertion exists at
   two layers rather than one.
2. **A stray SVG was emitted as a separate file** despite `assetsInlineLimit: 0`, orphaned rather
   than referenced. Harmless as it stood, but it is the shape of the trap the design review
   predicted, and the no-external-origin assertions now cover both layers.
3. **The build could not run from this worktree.** `libs/warroom-ui` deliberately owns no build
   tooling and a git worktree has no populated `node_modules/.bin`. The build lives in `apps/web`,
   which has the bundler, matching how `apps/edge` already bundles that library from its own config.
4. **`String(undefined)` made a platform-built widget look query-backed.** An empty `moduleId` on
   `agent.widget.validated` would have sent phase-4's topology cards to the executor, which has
   nothing to execute for them. Normalised away in the lifted fold.

## Owed

- **A live check against a real host.** Attach the connector in Claude or VS Code, call
  `get_incident_status` on an incident with cards, and confirm (a) the frame renders, (b) the cards
  carry real series, and (c) a host without the extension still shows the text. Record which hosts
  were confirmed. **Until this is done the feature should be considered unproven in the only place
  that matters**, however green the suite is.
- **The Go CLI.** The origin review called it a follow-up PR; it is a project. Its MCP server is
  hand-rolled and dependency-free, pins protocol `2024-11-05` rather than negotiating, has a closed
  `Tool` struct with no `_meta`, and no resources support at all.
- **A real drift, found while researching and unrelated to this feature.**
  `external/landfall-cli/internal/tools/tools.go:50` hardcodes seven widget types against the
  server's nine — `events` and `graph` from feature 20260921-140000 are missing — while its comment
  claims it is "kept in the same order as the server's list". The monorepo's drift test is
  one-directional (the CLI's enum must be a **subset**), so nothing catches this. Worth its own
  issue in that repository.
- **Data egress is a real consequence, not a defect.** What Landfall renders into somebody else's
  client is then held in somebody else's transcript, outside Landfall's tenancy and retention.
  Tenant isolation at request time is unchanged and per-viewer resolution is preserved; the frozen
  result afterwards is not Landfall's to govern. Recorded in the spec so that enabling this for an
  organisation is an informed choice.
