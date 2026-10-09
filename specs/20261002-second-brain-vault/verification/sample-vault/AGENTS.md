# AGENTS.md: how this vault is laid out

This vault is the Company second brain of Acme, rendered by Landfall on 2026-10-02 16:00 UTC. It is a projection: Landfall's own store is the source of truth, and every page outside `notes/` is generated from it. Read this file before you answer from the vault, automate over it, or add to it.

## Layout

| Path | What it holds |
|---|---|
| `Start here.md` | What the vault is and where to begin. |
| `AGENTS.md` | This file: the schema. |
| `index.md` | Every page, one line each, grouped by folder. Start a search here. |
| `log.md` | What changed, newest first. |
| `health.md` | A rule-based report of what needs attention. |
| `lessons/<Title>.md` | One page per lesson the brain holds, retired ones included. A renamed lesson also leaves a one-line redirect page at each earlier name. |
| `resources/<key>.md` | One page per resource: service, component, data store or external dependency. |
| `incidents/<Display id> <Title>.md` | One page per incident that has a learning review, with its findings quoted. |
| `improvements/<Title>.md` | One page per tracked recommendation. |
| `notes/` | Notes written by people. Nothing is generated here except `notes/README.md`. |
| `views/*.base` | Table views over lessons, resources and improvements (Obsidian Bases). |
| `maps/Architecture.canvas` | The architecture as a canvas (JSON Canvas 1.0). |
| `skills/<name>/SKILL.md` | Instructions for an agent working with this vault (Agent Skills format). |
| `.obsidian/types.json` | The type of each property. No workspace state, plugins or themes. |

## What is generated and what is a person's

- **Generated: never edit.** Every file outside `notes/`. Each download replaces these files, so an edit is lost the next time the vault is refreshed. To change what a lesson says, change it in Landfall (an administrator can correct or retire a lesson), or let the next incident teach the brain.
- **A person's: `notes/`.** Landfall writes only `notes/README.md` there. Everything else in `notes/` belongs to whoever wrote it and is left alone by a refresh, as long as the generated folders are replaced and `notes/` is kept.
- **Names are stable.** A page keeps its file name while its title does not change. When a lesson is reworded its file is renamed. Its earlier titles are kept in `aliases`, which Obsidian uses for search and link completion, and a one-line page with `type: redirect` is left at each earlier name and links to the lesson. So a link written to the earlier name, for example from `notes/`, opens the redirect page, one step from the lesson. No redirect page is written where another page now has that name, or for an earlier name that carried a ` (2)` suffix. A redirect page is not listed in `index.md`, not counted as a lesson, and filtered out of the table views.
- **File names.** The characters `* " \ / < > : | ? # ^ [ ]` and the backtick become a space, typographic dashes and quotation marks are written as `-` and `'` and an ellipsis is dropped, characters that cannot be seen (direction marks, zero-width characters) are removed, runs of spaces collapse, a trailing `.md` in a title is dropped, and a name is at most 120 characters and 200 bytes. Two pages that would share a name get ` (2)`, ` (3)`, the oldest keeping the plain name.

## Properties

Properties are flat, and a name has one type across the whole vault. A link inside a property is always quoted.

| Name | Type | On | Meaning |
|---|---|---|---|
| `type` | text | all four, redirect pages | `lesson`, `resource`, `incident` or `improvement`. `redirect` on the one-line page left at an earlier name of a renamed lesson. |
| `title` | text | all four | The page title as Landfall holds it. The file name is derived from it. |
| `aliases` | aliases | lesson | Earlier titles of the lesson. Obsidian offers them in search and in link completion. A link written to an earlier name is served by the redirect page left there, not by this property. |
| `tags` | tags | all four | Nested tags such as `lesson/stability`, `maturity/growing`, `resource/assumed`, `priority/p1`. |
| `lens` | text | lesson | `architecture`, `stability`, `continuity` or `response`: what kind of thing the lesson is about. |
| `maturity` | text | lesson | `seedling`, `growing`, `established` or `retired`. See the ladder below. |
| `status` | text | lesson, improvement, incident | Lesson: `active` or `retired`. Improvement: `open`, `done` or `dismissed`. Incident: its last recorded status. |
| `contested` | checkbox | lesson | True when another active lesson contradicts or replaces it. |
| `incident_count` | number | lesson, resource | Distinct incidents behind the page. |
| `evidence_count` | number | lesson, resource | Quoted findings behind the page that still stand. |
| `uses` | number | lesson | Later incidents the lesson was offered to. |
| `helped` | number | lesson | Of those, the ones where it helped. |
| `resource` | text | lesson | The resource the lesson is about, as a quoted link. |
| `incidents` | list | lesson, resource, improvement | The incidents behind the page, as quoted links. |
| `resource_type` | text | resource | `service`, `component`, `data_store` or `external_dependency`. |
| `assumed` | checkbox | resource | True when the resource is known only from incidents. |
| `depends_on` | list | resource | Resources this one depends on, as quoted links. |
| `used_by` | list | resource | Resources that depend on this one, as quoted links. |
| `kind` | text | improvement | `investigate`, `mitigate`, `repair`, `detect` or `prevent`. |
| `priority` | text | improvement | `p1`, `p2` or `p3`. |
| `owner` | text | improvement | The name of the person who owns it, when one does. |
| `tracker` | text | improvement | The address of the ticket in the team's own tracker. |
| `lesson` | text | improvement | The lesson the recommendation follows from, as a quoted link. |
| `created` | date (YYYY-MM-DD) | lesson, improvement | When it was first learned or recommended. |
| `updated` | date (YYYY-MM-DD) | all four | When it last changed: a lesson was touched, a resource was last seen, an incident was reviewed, an improvement changed status. |
| `last_confirmed` | date (YYYY-MM-DD) | lesson | When the newest finding it still rests on was stated. |
| `opened` | date (YYYY-MM-DD) | incident | When the incident opened. |
| `resolved` | date (YYYY-MM-DD) | incident | When it was resolved. |
| `landfall_id` | text | all four | Landfall's own id for the thing. Present in a downloaded vault only. |
| `landfall_url` | text | all four | The address of this page in Landfall. Left out of a page read over the connector when the page is named differently there (a title that quotes an identifier is masked). |
| `name` | text | skills | The skill's name (Agent Skills format). |
| `description` | text | skills | What the skill does and when to use it (Agent Skills format). |

## Relation words

A lesson can be related to another lesson. The relation is recorded with a reason, and shown under "Connected to" on both pages.

| Word | Meaning | Seen from the other side |
|---|---|---|
| `confirms` | A later incident showed the same thing again. | confirmed by |
| `refines` | It sharpens the other lesson: narrower, more exact, or with a condition added. | refined by |
| `contradicts` | It says the other lesson does not hold. Both stay, and the other is marked contested. | contradicted by |
| `replaces` | It takes the place of the other lesson, which is retired or contested. | replaced by |

## The maturity ladder

Maturity is derived every time the brain is read. It is never typed in, so it cannot go stale.

| Maturity | Rule |
|---|---|
| `seedling` | One incident supports it and it has not helped anywhere yet. Treat it as a lead. |
| `growing` | Two incidents support it, or it helped in a later incident, or a person added it by hand. |
| `established` | Three or more incidents support it, or two incidents and at least one later incident where it helped. A contested lesson is never established. |
| `retired` | No longer in force: an administrator retired it, the findings it rested on were withdrawn, or a later lesson replaced it. It stays in the vault with its history. An entry that was given an expiry date and has passed it is not in the vault, as it is no longer listed in Landfall. |

Independence is counted by incident. The same incident read twice is one.

## How evidence is cited

- A finding is a statement a war room admitted during an incident. Landfall copies its words; no model rewrites a quote.
- On an incident page, each quoted finding is a quote callout followed by a block id on a line of its own, of the form `^ev-<seq>`, where `<seq>` is the finding's place on the incident's timeline.
- A lesson or a resource cites a finding as a blockquote followed by a link to that block, for example `[[incidents/Acme 3 Checkout errors#^ev-5|Acme 3, finding 5]]`.
- A finding that was withdrawn later is still shown, marked **Withdrawn**. It no longer counts as support.
- A finding from an incident that has no learning review is named in plain words, without a link, because that incident has no page.

## Links

- Internal links are wiki links with the full path and no extension, for example `[[lessons/Title]]`, with a label where the label differs: `[[lessons/Title|Title]]`.
- A canvas or a view is linked with its extension: `[[maps/Architecture.canvas]]`.
- External addresses are ordinary Markdown links.

## The log

`log.md` is newest first. Each entry is a heading `## [YYYY-MM-DD] action | page title` followed by one line that links the page and says what happened. The heading is easy to search: every entry of one day starts with `## [` and that date.

## Answering from this vault

1. Start at `index.md`. Find the pages by name, then follow links.
2. Cite the page path and quote the finding a claim rests on.
3. Say how mature a lesson is. Do not present a seedling or a contested lesson as settled.
4. A lesson describes past incidents. It is a lead for a current one, never its cause.
5. When the vault has nothing on a question, say that it does not know.
