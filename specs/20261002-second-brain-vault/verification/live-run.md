# Live run (2026-10-02)

The feature was run end to end before it was merged, on an isolated local stack: its own database
with four incidents learned by the real learning pass, the API on port 3004, the web app on 5177.

## The export, opened in Obsidian 1.13.7

Obsidian was installed for this check and the vault was inspected from inside the app, through
Obsidian's own index (`app.metadataCache`), not by reading files. The script is
`obsidian/check-in-obsidian.mjs`; it connects to the app's debugging port.

| Check | Real export (4 incidents) | Sample vault |
| --- | --- | --- |
| Files Obsidian indexed | 33 | 28 |
| Links | 223 | 132 |
| Links Obsidian could not resolve | 0 | 0 |
| Links to a quoted finding (`#^ev-N`) | 84, all resolve | 25, all resolve |
| What the block id is attached to | the quote callout, all 84 | the quote callout, all 25 |
| Following an evidence link | lands on the incident page and flashes the quote | same |
| Property types from `.obsidian/types.json` | checkbox, number, date, tags, aliases, list: all applied | same |
| `views/Lessons.base` | a table grouped by maturity, 4 rows | 5 rows; the redirect page is left out |
| `views/Resources.base`, `views/Improvements.base` | render | render |
| `maps/Architecture.canvas` | 4 cards, 2 arrows labelled "depends on" | 3 cards, 1 arrow |
| A renamed lesson's old name | not applicable | resolves to the redirect page, which links to the lesson |
| A person's own note in `notes/` | not applicable | links by old and new name resolve; an embed of a quoted finding shows the quote |

Two things were changed because of what the app showed:

- **The block id layout.** Obsidian's rule for a quote or a callout is a blank line, the id on its
  own line, a blank line. The export wrote the id directly under the quote. With the documented
  layout every id is attached to its callout (the table above).
- **The architecture cards.** A card that shows a whole resource page opens on its properties, so
  every card read "Properties, type, resource". Each resource page now carries a one-line summary
  block (`^summary`) and its card shows that line.

One thing is left to the reader: Obsidian shows the file name above a page by default, and every
page has its own heading, so a title appears twice. The start page says where to turn that off.
The vault ships no app settings of its own, so it never overwrites a person's.

Screenshots are in `obsidian/`.

## The connector, from a remote client

A client built on the MCP SDK ran the whole handshake against the local API: discovery, dynamic
registration, the consent decision with a signed-in session, the token exchange. Then every tool.

| Check | Result |
| --- | --- |
| Tools listed | 17, the four brain tools among them |
| Prompts listed | `brain-query`, `brain-health`, `brain-review` |
| `brain_index` | an overview: top pages, and each folder's count and first pages; `folder` lists one part |
| `brain_index` with `limit` and no `folder` | refused with a sentence that says why |
| `brain_search` | the lesson first, then its improvement and its incident |
| `brain_read` | the page with its properties; a path with `#^ev-3` is accepted; `maxChars` returns a part and the next offset |
| `brain_read` with `../../etc/passwd` | refused |
| Internal ids in any result | none |
| Integration suite (Testcontainers) | 54 of 54 |

## The Wiki view

Checked in a browser in both themes: the start page, a lesson with its properties and links, the
jump from a lesson to the quoted finding on its incident page, a resource, the health report, a
table view and the canvas shown as text, a missing page, a lesson and an incident opened by id, the
quick switcher, Download for Obsidian and the Connect dialog. The end-to-end browser tests pass
(17 of 17).

## On production, after the deploy (2026-10-02)

The feature deployed with #2319 and its follow-up #2320. Both tests were then repeated against
production itself, as the operator, with the organization's real brain.

### The export

| Check | Result |
| --- | --- |
| `tree` and `archive` | 200, about one second each; 41 files, 53 KB |
| Unpacked with Finder's engine (`ditto`) | 41 files |
| Unpacked with Apple's command-line `unzip` | failed on the first export, works since #2320 (see below) |
| Opened in Obsidian 1.13.7 | 40 files indexed, 313 links, none unresolved |
| Links to a quoted finding | 127, all attached to their quote callout |
| Table views and the canvas | 7 lessons grouped by maturity; 8 resource cards, 7 arrows |

### The connection, from a remote client

A client built on the MCP SDK connected to `https://api-dev.landfalls.ai/o/landfall/mcp`, the
address the Connect dialog shows: discovery, dynamic registration, consent with the operator's
session, token exchange. About 3 seconds to connect, about 200 ms a call.

| Check | Result |
| --- | --- |
| Tools and prompts | 17 tools, the four brain tools among them; three prompts |
| `brain_index`, `brain_search`, `brain_read`, `brain_recent_changes` | real pages of the organization's brain; no internal id in any result |
| A path outside the vault | refused |
| The grant the test created | listed under Connected assistants and revoked there (since #2320) |

### Two defects only production could show, fixed in #2320

- **A connected assistant could not be seen or revoked.** The connection worked, and then it was
  not in the list. `mcp_grants` is under row level security and the `/me/assistants` routes read
  it with no tenant, which matches nothing under the application role. The integration suite reads
  as a superuser and could not see it. After the fix the operator's list shows the seven
  connections made since August, which had been invisible.
- **Apple's `unzip` stopped on five page names.** They held an en dash or an ellipsis from English
  titles. The archive was correct and Finder unpacked it. Names now use plain ASCII for typographic
  punctuation.

### Left for a person

- The consent screen and every `landfall_url` in the vault point at `dev.landfalls.ai`, because
  that is the web address the production API is configured with (`WEB_BASE_URL`). The app is also
  served at `app.landfalls.ai`, which is the address people are told to use.
- A client that is a product, not a script: add the connector address in Claude or in a coding
  agent and approve it in the browser. The handshake those clients run is the one tested here.
- The Edge desktop panel was not opened.
