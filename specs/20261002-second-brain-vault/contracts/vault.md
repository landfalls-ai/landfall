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
resources/<key>.md
incidents/<DISPLAY-ID> <Title>.md
improvements/<Title>.md
notes/README.md                 the folder for people's own notes; nothing else is generated here
views/Lessons.base  views/Resources.base  views/Improvements.base
maps/Architecture.canvas        JSON Canvas 1.0
skills/brain-schema/SKILL.md  skills/brain-query/SKILL.md  skills/brain-health/SKILL.md
skills/brain-review/SKILL.md  skills/brain-notes/SKILL.md
.obsidian/types.json            property types only; no workspace, plugins or themes
```

**File names.** From the title (lessons, improvements), the key (resources) or display id plus title
(incidents). Characters `* " \ / < > : | ? # ^ [ ]` and control characters become a space; runs of spaces
collapse; trailing dots and spaces are trimmed; at most 120 characters; a collision gets ` (2)`, ` (3)` in
a stable order (oldest first). Paths use `/`.

**Links.** `[[lessons/Title]]` style full-path wiki links without the extension, with `|label` where the
label differs. External URLs use Markdown links. Evidence on an incident page is a quote callout whose
last line is `^ev-<seq>`; a lesson cites it as `[[incidents/ACME-3 Title#^ev-5]]`.

**Properties** (flat; one type per name across the vault):

| Name | Type | On |
|---|---|---|
| `type` | text: `lesson` `resource` `incident` `improvement` | all four |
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
| `landfall_url` | text | all four |

## 2. The library (`libs/brain-vault`, pure, no I/O)

```ts
interface VaultInput {
  org: { slug: string; name: string };
  generatedAt: string;                       // ISO
  webBaseUrl: string;                        // for landfall_url
  lessons: VaultLesson[];                    // every non-deleted entry, retired included
  resources: VaultResource[];                // active architecture elements with evidence
  dependencies: VaultDependency[];           // active depends_on relationships with evidence
  incidents: VaultIncident[];                // incidents that have a complete learning review
  improvements: VaultImprovement[];
}
interface VaultFile { path: string; content: string; kind: PageKind; title: string; summary: string }
type PageKind = 'start' | 'schema' | 'index' | 'log' | 'health' | 'lesson' | 'resource' | 'incident'
              | 'improvement' | 'note' | 'skill' | 'view' | 'canvas' | 'config';

renderVault(input: VaultInput, opts: { ids: 'include' | 'omit' }): VaultFile[];
linksOf(files: VaultFile[]): Array<{ from: string; to: string }>;      // resolved wiki links, md pages only
resolvePath(files: VaultFile[], pathOrAlias: string): { path: string; redirected: boolean } | null;
searchVault(files: VaultFile[], query: string, limit: number): Array<{ path; title; kind; summary; snippet }>;
```

`renderVault` is deterministic: same input, same bytes. With `ids: 'omit'` no output contains a UUID.

## 3. REST (under `o/:slug/memory/vault`, session auth, org `member`)

### `GET tree`
```ts
{ generatedAt: string; org: { slug: string; name: string };
  pages: Array<{ path: string; title: string; kind: PageKind; folder: string; summary: string;
                 maturity?: string; lens?: string; status?: string }>;
  links: Array<{ from: string; to: string }> }
```
Every file of the vault is listed; `links` covers Markdown pages.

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
  redirectedFrom?: string }         // when `path` was an earlier title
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

| Tool | Input | Returns |
|---|---|---|
| `brain_index` | none | `{ generatedAt, pages: [{ path, title, kind, summary }], index: string }` (`index` is `index.md`) |
| `brain_search` | `{ query: string, limit?: number }` (limit 1 to 20, default 8) | `{ results: [{ path, title, kind, summary, snippet }] }` |
| `brain_read` | `{ path: string }` | `{ path, title, kind, markdown: string, outgoing: [{path,title}], backlinks: [{path,title}] }`; unknown path: `{ found: false, nearest: [...] }` |
| `brain_recent_changes` | `{ limit?: number }` (1 to 50, default 20) | `{ changes: [{ date, action, title, path }] }` |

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
