# Research: the second brain as a vault (2026-10-02)

Two passes: the web (sources linked; read on the page unless marked) and the code at `dev` `3bd34391`.

## A. The "LLM wiki" pattern

- Karpathy's gist "LLM Wiki" (4 April 2026): three layers (immutable raw sources, a wiki of Markdown the
  model owns, a schema file such as `AGENTS.md`); operations ingest, query, lint; `index.md` with one line
  per page; `log.md` append-only with a parseable prefix (`## [2026-04-02] ingest | Title`). It works
  because the wiki is "a persistent, compounding artifact" and the bookkeeping is what models do not tire
  of. The index alone carries hundreds of pages; beyond that, add search.
  https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f
- In production the pattern needs live feeds, deterministic checks ("hooks enforce what instructions
  suggest"), vault-wide lint and provenance separating human from model text.
  https://aaronfulkerson.com/2026/04/12/karpathys-pattern-for-an-llm-wiki-in-production/
- Implementations: claude-obsidian (`wiki-ingest`, `wiki-query`, `wiki-lint`).
  https://github.com/AgriciDaniel/claude-obsidian
- Anthropic's memory tool is a directory of files with view, create, replace, insert, delete, rename.
  https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool

Mapping to Landfall: admitted findings are the raw sources, the learning pass is ingest, the vault is the
wiki, `AGENTS.md` is the schema, the health report is lint by rule.

## B. Obsidian's formats

- A vault is a folder of Markdown plus `.obsidian/`. https://obsidian.md/help/data-storage
- Properties: YAML frontmatter; types text, list, number, checkbox, date, date and time, tags; one type
  per name vault-wide; no nesting; links in properties must be quoted. https://obsidian.md/help/properties
- Links: `[[Note]]`, `[[Note#Heading]]`, `[[Note#^block]]`, `[[Note|text]]`, embeds `![[...]]`; characters
  `# | ^ : %% [[ ]]` can break links. https://obsidian.md/help/links
- Tags nest with `/`; aliases feed link completion. https://obsidian.md/help/tags https://obsidian.md/help/aliases
- Bases: a `.base` file is YAML with `filters`, `formulas`, `properties`, `views` (table, cards, list...).
  https://obsidian.md/help/bases/syntax
- Canvas: JSON Canvas 1.0, `nodes` (text, file, link, group) and `edges` with labels. https://jsoncanvas.org/spec/1.0/
- Graph view: notes and their internal links, groups by query, a local graph with depth.
  https://obsidian.md/help/plugins/graph
- Ship only property types; never workspace state or plugins. https://publish.obsidian.md/git-doc/Tips-and-Tricks
- Invalid file-name characters reported: `* " \ / < > : | ?`.
  https://forum.obsidian.md/t/invalid-filename-message-doesnt-mention-question-marks/9870

## C. Skills

- kepano/obsidian-skills (MIT): `obsidian-markdown`, `obsidian-bases`, `json-canvas`, `obsidian-cli`,
  `defuddle`, `knap`, in the Agent Skills format. https://github.com/kepano/obsidian-skills
- The format: `SKILL.md` with `name` and `description`, optional `scripts/`, `references/`, `assets/`,
  body under 500 lines. https://agentskills.io/specification
- "Keep learning" comes from community packs (ingest, reconcile, health, scheduled reviews), not from the
  official skills. https://github.com/eugeniughelbur/obsidian-second-brain

## D. Remote connection

- MCP: tools are the portable surface; resources and prompts are optional per client.
  https://modelcontextprotocol.io/specification/2025-11-25/server/resources
- Claude connectors: Streamable HTTP with OAuth; tools, prompts, resources; no resource subscriptions.
  https://claude.com/docs/connectors/building
- ChatGPT needs `search` and `fetch` with exact shapes for citations. https://developers.openai.com/api/docs/mcp
- Skills over MCP is an extension with partial host support. https://modelcontextprotocol.io/extensions/skills/overview
- Comparable servers expose search, fetch or read page, and listing (Notion, Atlassian, Glean).

## E. Keeping a download current

- Readwise's plugin never overwrites; renamed files duplicate. https://docs.readwise.io/readwise/docs/exporting-highlights/obsidian
- The Linear plugin keeps identity in frontmatter. https://github.com/casals/obsidian-linear-integration-plugin
- Generic sync keeps "newer or larger". https://github.com/remotely-save/remotely-save

Adopted: identity in `landfall_id`, generated folders are Landfall's, `notes/` is the person's.

## F. Code facts (dev at 3bd34391)

- One presenter builds list and detail entries: `apps/core-api/src/org-memory/memory-entry-presenter.ts`
  (`toListItems`, `detail`). Tenant-wide links and citations exist (`listLinks(tenantId)`,
  `findCitations(tenantId)`); history is per entry (`listEvents`).
- `LearningReviewStore` has only `get(tenant, incident, closeSeq)`; a tenant-wide list is needed.
- Architecture: `ArchitectureMapService.getPicture`, `whyElement`, `whyRelationship`; evidence is
  tenant-wide in the store port.
- `ImprovementsService.list(tenantId, 'all')`.
- `OrgMemoryModule` does not export the presenter or the review store.
- Hosted connector: `libs/mcp-gateway/src/tools.ts` (`READ_TOOLS`, thirteen reads, one write behind
  `mcp:ack`), `mapping.ts` `dispatchTool`, the `IncidentReader` port, `incident-reader.ts`; OAuth with
  dynamic client registration; endpoints `/mcp`, `/o/:slug/mcp`, `/o/:slug/i/:number/mcp`; org-wide memory
  tools refuse incident-scoped grants; **any result containing a UUID throws** (`redact.ts`); 60 requests
  per minute; one static UI resource, no prompts; catalog pinned by `tools.spec.ts` and by the
  integration spec ("exactly the thirteen reads").
- Downloads: the audit export is the pattern (`audit.controller.ts`, `Content-Disposition` exposed by
  CORS, `fetchResponse` and a blob anchor in the client). No zip library is a direct dependency;
  `fflate` is in the lockfile through another package.
- Markdown: `renderMarkdown` in `libs/warroom-ui/src/warroom/markdownNodes.tsx` (restricted React tree
  from `marked`), not exported from the library index.
- The second brain page: views Map, List, Architecture, Improvements; `view` and `thought` in the query
  through the host seam; `canAdminister` from the server.
- Edge: every function in `libs/org-ui/src/api` needs a proxy allowlist row; blobs over 700 KB open
  externally.
- The command line tool (Go, separate repository) has no memory tool; a `recall` there is a separate PR
  and a four-part pin move. A coding agent can use the hosted connector directly instead.
