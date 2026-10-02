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
