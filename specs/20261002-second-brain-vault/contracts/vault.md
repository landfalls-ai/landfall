# Contract: the second brain vault

Authoritative for both tracks (backend and interface). Three surfaces serve ONE rendering: the files in
the archive, the pages the connector returns and the pages the Wiki view shows come from the same pure
function, `renderVault`.

## 1. Vault layout

```
Start here.md
AGENTS.md                       the schema: layout, properties, relation words, rules
index.md                        every page, one line each, grouped by folder
log.md                          what changed, newest first:  ## [2026-10-02] learned | <page title>
health.md                       the rule-based report (FR-007)
lessons/<Title>.md
lessons/<Earlier title>.md      a redirect page: one line that links to the renamed lesson (see below)
resources/<key>.md
incidents/<DISPLAY-ID> <Title>.md
improvements/<Title>.md
notes/README.md                 the folder for people's own notes; nothing else is generated here
views/Lessons.base  views/Resources.base  views/Improvements.base
maps/Architecture.canvas        JSON Canvas 1.0; each card is a file node with subpath `#^summary`,
                                the one-line summary block every resource page carries
skills/brain-schema/SKILL.md  skills/brain-query/SKILL.md  skills/brain-health/SKILL.md
skills/brain-review/SKILL.md  skills/brain-notes/SKILL.md
.obsidian/types.json            property types only; no workspace, plugins or themes
```

**File names.** From the title (lessons, improvements), the key (resources) or display id plus title
(incidents). Characters `* " \ / < > : | ? # ^ [ ]`, the backtick and control characters become a space; typographic dashes and quotation marks are
written as `-` and `'` and an ellipsis is dropped, so an English title gives an ASCII name;
direction marks and zero-width characters (U+200B to U+200F, U+202A to U+202E, U+2066 to U+2069, U+FEFF)
are removed; runs of spaces collapse; trailing dots and spaces are trimmed; a trailing `.md` is dropped;
at most 120 characters AND at most 200 UTF-8 bytes, cut between code points (a file system allows 255
bytes per name, and 120 CJK characters are 360); a collision gets ` (2)`, ` (3)` in a stable order (oldest
first), the suffix inside both limits. Paths use `/`. The backtick is forbidden because the link reader
blanks inline code before it looks for links, so a name holding one would hide every link to its page.

**Links.** `[[lessons/Title]]` style full-path wiki links without the extension, with `|label` where the
label differs. A label never holds `[`, `]`, `|`, a backtick or an invisible character; the page's own
heading and `title` property keep the title as written. External URLs use Markdown links.

**Evidence blocks.** On an incident page each quoted finding is a quote callout (`> [!quote] Finding 5`,
then the quoted lines), followed by a BLANK line, then the block id `^ev-<seq>` on a line of its own, then
a blank line. That is Obsidian's rule for a structured block (a quote, a callout, a list, a table): written
as the callout's last line, the id would be read as one more line of the quote. A lesson cites the block
as `[[incidents/ACME-3 Title#^ev-5]]`.

**Quoted text.** Text that came from an incident is escaped before it is placed in a page: wiki link
brackets, comment markers, raw HTML, a trailing block id, a leading block marker, and a leading `[!`, so a
quoted finding cannot become a link, a heading, a block target or a callout of a kind it chose.

**Renamed lessons.** A lesson whose title changed gets a new file name. Its earlier titles are kept in
`aliases` (Obsidian uses them for search and link completion; they do NOT make a written link resolve), and
at each earlier name a redirect page is written: properties `type: redirect` and `title`, and one sentence
that links to the lesson. So a link a person wrote in `notes/` to the earlier name opens that page after a
new download. A redirect page never takes a name a real page has (it is skipped), the oldest lesson wins a
shared earlier title, and an earlier name that carried a ` (2)` suffix gets none. Redirect pages are not
listed in `index.md`, not counted as lessons, filtered out of the `.base` views (each view filters on
`type`), never a search result, never a source in `linksOf` or a backlink, and not asked "does anything
link here" by the health report. Inside Landfall a redirect page is followed: `resolvePath`, `GET page` and
`brain_read` answer its path with the lesson and say it was redirected.

**Properties** (flat; one type per name across the vault):

| Name | Type | On |
|---|---|---|
| `type` | text: `lesson` `resource` `incident` `improvement`; `redirect` on a redirect page | all four, redirect pages |
| `title` | text | all |
| `aliases` | list | lessons (earlier titles) |
| `tags` | list, e.g. `lesson/stability`, `maturity/growing` | all |
| `lens` | text | lesson |
| `maturity` | text | lesson |
| `status` | text | lesson, improvement, incident |
| `contested` | checkbox | lesson |
| `incident_count`, `evidence_count`, `uses`, `helped` | number | lesson, resource |
| `resource` | text, quoted wiki link | lesson |
| `incidents` | list of quoted wiki links | lesson, resource, improvement |
| `resource_type` | text | resource |
| `assumed` | checkbox | resource |
| `depends_on`, `used_by` | list of quoted wiki links | resource |
| `kind`, `priority`, `owner`, `tracker` | text | improvement |
| `lesson` | text, quoted wiki link | improvement |
| `created`, `updated`, `last_confirmed`, `opened`, `resolved` | date (YYYY-MM-DD) | as applicable |
| `landfall_id` | text | all four, ONLY when rendered with ids (the download) |
| `landfall_url` | text | all four; left out with `ids: 'omit'` when the page is named differently in the Wiki view (a title that quotes an identifier is masked before the page is named) |

## 2. The library (`libs/brain-vault`, pure, no I/O)

```ts
interface VaultInput {
  org: { slug: string; name: string };
  generatedAt: string;                       // ISO
  webBaseUrl: string;                        // for landfall_url
  lessons: VaultLesson[];                    // what the member list shows: not deleted, not expired, retired included
  resources: VaultResource[];                // active architecture elements with evidence
  dependencies: VaultDependency[];           // active depends_on relationships with evidence
  incidents: VaultIncident[];                // incidents that have a complete learning review
  improvements: VaultImprovement[];
}
interface VaultFile { path: string; content: string; kind: PageKind; title: string; summary: string }
type PageKind = 'start' | 'schema' | 'index' | 'log' | 'health' | 'lesson' | 'resource' | 'incident'
              | 'improvement' | 'redirect' | 'note' | 'skill' | 'view' | 'canvas' | 'config';

renderVault(input: VaultInput, opts: { ids: 'include' | 'omit' }): VaultFile[];
linksOf(files: VaultFile[]): Array<{ from: string; to: string }>;      // resolved wiki links, md pages only
resolvePath(files: VaultFile[], pathOrAlias: string): { path: string; redirected: boolean } | null;
searchVault(files: VaultFile[], query: string, limit: number): Array<{ path; title; kind; summary; snippet }>;
```

`renderVault` is deterministic: same input, same bytes, whatever order the input's lists arrive in, nested
lists included (a lesson's relations are written by relation, then the other lesson's title, then its id).
With `ids: 'omit'` no output contains a UUID.

`resolvePath` resolves, in order: a path (with or without `.md`, any case); an earlier title that holds a
`/`, tried whole; a bare file name; an earlier title, as it was written or as the file name it had (so
`lessons/Redis evictions under load.md` finds the lesson once titled `Redis: evictions under load?`). A
redirect page is never the answer: the lesson it points at is, with `redirected: true`.

Nothing from a demo room reaches the input (FR-008): core-api asks about every incident a lesson names
(its sources, its quoted findings, where it was used, what changed it), drops those parts when the incident
is a demo room, and drops a lesson whose every source incident is one.

## 3. REST (under `o/:slug/memory/vault`, session auth, org `member`)

### `GET tree`
```ts
{ generatedAt: string; org: { slug: string; name: string };
  pages: Array<{ path: string; title: string; kind: PageKind; folder: string; summary: string;
                 maturity?: string; lens?: string; status?: string;
                 entryId?: string;       // lesson rows: the memory entry
                 incidentId?: string }>; // incident rows
  links: Array<{ from: string; to: string }> }
```
Every file of the vault is listed except redirect pages; `links` covers Markdown pages. The ids let
another view name the page it wants (`view=wiki&entry=<id>`, `view=wiki&incident=<id>`) without matching
on a title, which two lessons can share.

### `GET page?path=<path>`
```ts
{ path: string; title: string; kind: PageKind;
  properties: Record<string, string | number | boolean | string[]>;
  markdown: string;                 // the body, without the frontmatter block
  raw: string;                      // the whole file as it is in the archive
  entryId?: string;                 // lesson pages: the memory entry, to open its "why" panel
  incidentId?: string;              // incident pages
  outgoing: Array<{ path: string; title: string }>;
  backlinks: Array<{ path: string; title: string; context: string }>;   // context: the linking line
  redirectedFrom?: string }         // when `path` was an earlier title or a redirect page
```
404 body: `{ message: string; nearest: Array<{ path: string; title: string }> }`.
Non-Markdown files (`.base`, `.canvas`, `.json`) return `markdown: ''` and their text in `raw`.

### `GET archive`
`200 application/zip`, `Content-Disposition: attachment; filename="<slug>-second-brain-<YYYY-MM-DD>.zip"`.
All files under one top folder `<slug>-second-brain/`. Rendered with `ids: 'include'`. Writes one audit
record `memory.vault.exported` with the actor and the file count.

## 4. Hosted connector (MCP)

Four read tools, scope `mcp:read`, organization-wide grant only (refused to an incident-scoped grant like
`query_org_memory`). Rendered with `ids: 'omit'`; the connector's rule that no result may contain a UUID
stays in force.

**Every result is bounded.** A client refuses a tool result that is too large (a common default is 25,000
tokens), and a brain of a hundred lessons listed whole was 111 KB. So no tool returns "everything": the
index is an overview, a folder is listed a part at a time, and a page is read a part at a time. Each part
names the offset of the next. A row is `{ path, title, kind, summary }`, with a title over 160 characters
cut.

| Tool | Input | Returns |
|---|---|---|
| `brain_index` | none | The overview: `{ generatedAt, total, top: [row], folders: [{ folder, count, pages: [row], more }], next: string }`. `top` is the top-level pages; each folder carries its count and its first 8 pages; `next` says how to get the rest. Under 40 KB for any brain. |
| `brain_index` | `{ folder, limit?, offset? }` (folder one of `lessons` `resources` `incidents` `improvements` `notes` `views` `maps` `skills`; limit 1 to 100, default 50; offset 0 or more) | One part of a folder: `{ generatedAt, folder, count, offset, pages: [row], nextOffset: number \| null, next: string \| null }`. Never more than 36,000 bytes of rows, whatever the limit. `limit` or `offset` without `folder` is refused. |
| `brain_search` | `{ query: string, limit?: number }` (limit 1 to 20, default 8) | `{ results: [{ path, title, kind, summary, snippet }] }` |
| `brain_read` | `{ path: string, offset?: number, maxChars?: number }` (maxChars 1,000 to 80,000, default 40,000) | `{ path, title, kind, markdown, offset, totalChars, truncated, nextOffset: number \| null, next: string \| null, outgoing: [{path,title}], outgoingTotal, backlinks: [{path,title}], backlinksTotal, anchor? }`. `markdown` is the file from `offset`, at most `maxChars` characters, cut at a line end; at most 30 links each way, with the totals. Unknown path: `{ found: false, nearest: [...] }` |
| `brain_recent_changes` | `{ limit?: number }` (1 to 50, default 20) | `{ changes: [{ date, action, title, path }] }` |

`brain_read` takes a link target as its path, fragment included: `incidents/Acme 3 Title#^ev-5`. The
fragment is taken off before the page is looked up, and the result carries
`anchor: { id, found, offset?, block? }`: whether the page has that block (or heading), where it starts,
and for an evidence block the quoted text it closes. Redirect pages and `.obsidian/types.json` are not
listed by `brain_index`, as `index.md` does not list them.

Prompts (for clients that support them): `brain-query`, `brain-health`, `brain-review`, each returning the
matching skill's body. The connector instructions gain a paragraph on the brain: start at `brain_index`,
cite page paths and quoted findings, say when the brain does not know.

## 5. Skills (Agent Skills format: frontmatter `name`, `description`; body under 500 lines)

| Skill | Purpose |
|---|---|
| `brain-schema` | The layout, the properties, the relation words, what is generated and what is a person's. |
| `brain-query` | Answer from the brain: start at the index, follow links, cite the page and the quoted finding, state maturity, say when it does not know. |
| `brain-health` | Read `health.md`, explain each item and what would resolve it. |
| `brain-review` | A periodic review: what was learned, what matured, what is contested, which improvements are open and old. |
| `brain-notes` | Add a person's own notes under `notes/`, link them to generated pages, never edit generated folders. |
