# Feature Specification: The second brain as a vault: a wiki you can read, download and connect to

**Feature Branch**: `20261002-second-brain-vault`
**Created**: 2026-10-02
**Status**: Draft, implementation requested by the operator
**Input**: Operator direction, 2026-10-02:

"The second brain needs to be eventually LLM Wiki and it needs to be pluggable and exportable. A user that
wants to download the company's second brain into Obsidian should be able to do it from Landfall. Another
option is being able to connect to this second brain from remote, so it will just enrich each connected
client: myself as a manager or myself as an investigator. I want to explore if we can actually implement
the second brain as a vault just like Obsidian is doing. Obsidian has skills about how to manage the second
brain and how to keep learning, I would like that. And Obsidian also has a nice user interface to interact
with the same second brain."

Builds on the self-learning second brain (`specs/20261002-second-brain-learning-cycle`, PR #2314).

## The idea in one paragraph

The second brain already learns by itself and keeps every belief with its evidence. This feature gives it
one more shape: a **vault**, a set of interlinked Markdown pages (lessons, resources, incidents,
improvements, an index, a change log, a health report, a schema file and skills) generated from what the
brain holds. The same vault is served three ways. A person **downloads** it and opens it in Obsidian. An
assistant or a coding agent **connects** to it remotely and reads it page by page. And Landfall itself
shows it as a **wiki**: a page with its properties, the pages that link to it, and a local graph. The
learning pass is what writes the wiki; nobody maintains it by hand.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Download the second brain and open it in Obsidian (Priority: P1)

A member opens the Company second brain and chooses Download for Obsidian. They get one archive. Unpacked
and opened as a vault, it shows a start page, an index of everything, one page per lesson, per resource,
per incident and per improvement, all linked to each other. The graph view draws lessons connected to the
services they are about and the incidents they came from. Table views list lessons by maturity and open
improvements. A canvas shows the architecture. Every lesson page quotes the findings it rests on and links
to the exact quote on the incident's page.

**Independent Test**: export a brain that holds two incidents, one lesson supported by both, two resources
and a dependency; unpack it; every wiki link resolves to a file in the archive, the lesson page links to
both incident pages and to its service page, and the files open in Obsidian with their properties shown.

**Acceptance Scenarios**:

1. **Given** a brain with lessons, resources, reviews and improvements, **When** a member downloads the
   vault, **Then** the archive contains a start page, an index, a change log, a health report, a schema
   file, one page per lesson, resource, incident and improvement, table views, an architecture canvas and
   skills.
2. **Given** any page in the archive, **Then** every internal link in it resolves to a page in the archive.
3. **Given** a lesson page, **Then** its properties carry its lens, maturity, dates, the incidents and the
   resource it is about as links, and its body carries the statement, the reasoning, each piece of
   evidence quoted with a link to that quote on the incident's page, its relations with reasons, and its
   history.
4. **Given** a lesson whose title was refined, **Then** its page carries its earlier titles as aliases, and
   a redirect page at each earlier name links to it.
5. **Given** an export, **Then** it is recorded in the organization's audit trail with who exported it.
6. **Given** a demo room, **Then** nothing from it is in the vault.

### User Story 2 - Connect an assistant or a coding agent to the second brain (Priority: P1)

A manager adds Landfall as a connector in their assistant; an investigator adds it to their coding agent.
From then on the client can read the brain: list what is in it, search it, read any page with its evidence
and links, and see what changed recently. The client is told how to use it: start at the index, cite the
page and the quoted finding, say when the brain does not know.

**Independent Test**: with a connector grant for an organization, an MCP client lists the brain's tools,
reads the index, searches for a term from a lesson, reads that lesson's page and receives the same content
the download holds, with no internal identifier in it.

**Acceptance Scenarios**:

1. **Given** an organization-wide connector grant, **When** the client lists tools, **Then** it finds tools
   to read the index, search, read a page and list recent changes of the second brain.
2. **Given** a page path from the index or a search result, **When** the client reads it, **Then** it gets
   the page as Markdown with its properties, links and quoted evidence.
3. **Given** a path that does not exist, **Then** the client gets a clear "no such page" answer with the
   nearest matches.
4. **Given** a grant scoped to one incident, **Then** the brain tools are refused, like the existing
   organization-wide memory tools.
5. **Given** a connected client that supports prompts, **Then** the brain's skills are offered as prompts.
6. Remote access is read-only.

### User Story 3 - Read the brain as a wiki inside Landfall (Priority: P1)

The Company second brain has a Wiki view. On the left, the vault's folders and pages. In the middle, the
page: its properties on top, then its text with links that open other pages. On the right, what links
here, what this page links to, and a small graph of its neighbours. A quick switcher finds a page by name.

**Acceptance Scenarios**:

1. **Given** the Wiki view, **When** a page is opened, **Then** its properties, body, backlinks, outgoing
   links and local graph are shown, and every internal link opens the linked page in the same view.
2. **Given** a page address copied from the browser, **Then** opening it shows that page.
3. **Given** a lesson in the List or Map view, **Then** there is a way to open its wiki page, and from a
   lesson's wiki page a way to open its "why" panel.

### User Story 4 - Skills that travel with the brain (Priority: P2)

The vault carries skills: short instruction files that teach an agent how the brain is laid out, how to
answer from it with citations, how to check its health, how to run a periodic review, and how to add a
person's own notes without touching what Landfall generates. The same skills are offered to connected
clients.

### User Story 5 - Keep a downloaded vault current (Priority: P3)

A person who downloaded the vault last week downloads it again and replaces the generated folders. Their
own notes, kept in the folder set aside for people, are untouched. Page names are stable, so their links
into generated pages keep working. A lesson whose title changed is renamed; its old title is kept as an
alias (which Obsidian uses for search and link completion, not to resolve a written link), and a one-line
redirect page is left at the old name that links to the lesson, so a link to the old name still opens a
page that leads there.

### Edge Cases

- A title that contains characters a file name cannot hold, or two pages with the same title.
- A very large brain: the archive is still produced; the index stays readable.
- An empty brain: the vault holds the start page, the schema, the skills and an index that says so.
- A retired lesson: it stays in the vault, marked retired, linked from what replaced it.
- A lesson whose evidence was withdrawn: the quote is shown as withdrawn.
- A person's name: pages carry no personal data beyond what the brain already shows to members.

## Requirements *(mandatory)*

### Functional Requirements

**The vault**

- **FR-001**: The product MUST be able to render the whole second brain of an organization as a vault: a
  set of Markdown pages and a small number of supporting files, deterministically from what the brain
  holds, so that two renders of the same state are identical except for the generation time.
- **FR-002**: The vault MUST contain: a start page; an index of every page with a one-line summary; a
  change log, newest first; a health report; a schema file that explains the layout, the properties and
  the relation words; one page per lesson, per resource, per incident that has a learning review, and per
  improvement; a folder set aside for people's own notes; table views over lessons, resources and
  improvements; an architecture canvas; and skills.
- **FR-003**: Internal links MUST be wiki links that resolve inside the vault. Properties MUST be flat and
  typed consistently across the vault. Links inside properties MUST be quoted.
- **FR-004**: A lesson page MUST carry lens, maturity, status, dates, supporting incidents, its resource,
  its statement, reasoning, each piece of evidence as a quote with a link to that quote's block on the
  incident page, relations with their reasons, history, and where it was used.
- **FR-005**: An incident page MUST carry the learning review and each quoted finding as an addressable
  block. A resource page MUST carry its type, whether it is assumed or known, what it depends on and what
  depends on it, the evidence for each, and the lessons about it. An improvement page MUST carry its kind,
  priority, status, end state, and its source incident and lesson.
- **FR-006**: Page names MUST be readable, valid on Windows, macOS and Linux, unique, and stable while the
  title does not change. Earlier titles MUST be kept as aliases and MUST still resolve inside Landfall, by
  the title as written and by the page address it had. In a downloaded vault a redirect page MUST be left
  at each earlier name that is still free, so that a link written to it leads to the lesson.
- **FR-007**: The health report MUST list, by rule and without a model: contested lessons, lessons resting
  on withdrawn evidence, seedlings older than 30 days, pages nothing links to, resources assumed from one
  incident only, and improvements open for more than 30 days.
- **FR-008**: Nothing from a demo room MUST appear in the vault. That holds for a lesson too: what a lesson
  quotes from a demo room, its use in one and its place among the lesson's sources are left out, and a
  lesson that only a demo room taught has no page.

**Download**

- **FR-009**: A member MUST be able to download the vault as one archive from the Company second brain.
- **FR-010**: The download MUST be recorded in the audit trail.
- **FR-011**: The archive MUST open in Obsidian as a vault with no plugin, and MUST NOT ship workspace
  state, plugins or themes.

**Remote connection**

- **FR-012**: The hosted connector MUST offer read tools for the second brain: index, search, read a page,
  recent changes, with paths as the only handles. Results MUST contain no internal identifier. Every result
  MUST stay small enough for a client to accept whatever the size of the brain: the index is an overview,
  and a folder listing or a page too large for one answer comes in parts, each naming where the next starts.
- **FR-013**: The brain tools MUST require an organization-wide grant and the read scope, and MUST be
  refused to an incident-scoped grant.
- **FR-014**: The connector's instructions MUST tell a client how to use the brain, and the skills MUST be
  offered as prompts to clients that support prompts.
- **FR-015**: Remote access MUST be read-only.

**Wiki view**

- **FR-016**: The Company second brain MUST have a Wiki view with a page tree, a page view with properties,
  backlinks, outgoing links and a local graph, and a quick switcher.
- **FR-017**: A wiki page MUST have an address that can be shared and opened directly.
- **FR-018**: Lesson pages and the existing List, Map and "why" panel MUST link to each other.

**Skills**

- **FR-019**: The vault MUST carry skills in the Agent Skills format for: the layout and vocabulary,
  answering from the brain with citations, checking its health, a periodic review, and adding a person's
  own notes.

### Key Entities

- **Vault**: the rendered set of files for one organization at one moment.
- **Page**: one Markdown file with properties, body, outgoing links and backlinks.
- **Skill**: an instruction file in the Agent Skills format.

## Success Criteria *(mandatory)*

- **SC-001**: A member gets from the Company second brain to an opened Obsidian vault in under two minutes.
- **SC-002**: 100% of internal links in an exported vault resolve.
- **SC-003**: A connected client can answer "what do we know about <service>" citing a page and a quoted
  finding, using only the brain tools.
- **SC-004**: A page read remotely, a page in the download and a page in the Wiki view carry the same
  content.
- **SC-005**: No remote result and no downloaded page contains anything from a demo room.

## Assumptions

- The store the brain already uses stays the single source of truth; the vault is a projection of it. The
  alternative (the vault as the store) is assessed in `plan.md` and not adopted.
- Download is on demand. A plugin that keeps an Obsidian vault in step automatically, and a git repository
  per organization, are later options.
- Remote clients read; they do not write. Teaching the brain stays with the learning pass and with the
  existing "add context" for administrators.
- A coding agent that uses the command line tool gets the brain through the hosted connector. A dedicated
  recall tool in the command line tool is a separate change in its own repository.
- The desktop app shows the Wiki view like the other views; a download larger than its transfer limit
  opens in the browser instead.
