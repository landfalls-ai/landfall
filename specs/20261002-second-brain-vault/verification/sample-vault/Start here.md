# Start here

This vault is the Company second brain of Acme: what the organization has learned from its incidents, written as pages that link to each other. Landfall generated it on 2026-10-02 16:00 UTC. Nobody maintains it by hand. After every incident a learning pass reads the findings the room admitted and updates the brain, and this vault is a rendering of what the brain holds.

It holds 4 lessons in force and 1 retired, 3 resources, 2 reviewed incidents and 2 improvements.

[Open the Company second brain in Landfall](https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo)

## Where to go

- [[index|Index]]: every page, one line each.
- [[health|Health]]: what needs attention, found by rule.
- [[log|Log]]: what changed, newest first.
- [[views/Lessons.base|Lessons]]: lessons in a table, grouped by maturity.
- [[views/Resources.base|Resources]]: resources in a table, assumed and known.
- [[views/Improvements.base|Improvements]]: recommendations, open ones first.
- [[maps/Architecture.canvas|Architecture]]: the resources and what depends on what, as a canvas.
- [[AGENTS]]: the schema. Read it before changing or automating anything here.
- [[notes/README|Your own notes]]: the one folder that is yours.

## How to read it

- A **lesson** says one thing the organization believes, why, and which findings it rests on. Every quoted finding links to the exact quote on the page of the incident it came from.
- A lesson has a **maturity**: seedling (one incident supports it), growing, established, or retired. Trust an established lesson more than a seedling, and read a contested one together with the lesson that disputes it.
- A **resource** is a service, component, data store or external dependency. It is marked assumed when only incidents have shown it exists.
- An **incident** page holds the learning review of that incident and the findings other pages cite.
- An **improvement** is a recommendation a review made. Landfall tracks it; a person carries it out.

## What is yours and what is generated

Everything outside `notes/` is generated and is replaced the next time you download the vault. Do not edit it: your changes would be lost. Write in `notes/` and link from there to any page. A page keeps its name while its title does not change. When a lesson is reworded its page is renamed, and a one-line redirect page is left at the earlier name that links to the lesson, so a link you wrote to the earlier name still opens a page that leads there.

## In Obsidian

- Every page starts with its own heading. If you see a title twice, turn off Show inline title under Settings, Appearance.
- The table views need the Bases core plugin and the architecture map needs Canvas. Both are on in a new vault.
- A card on the architecture map shows one line about its resource. Open the card to read the whole page.

## For an agent

Read [[AGENTS]] first, then use the skills: [[skills/brain-schema/SKILL|brain-schema]], [[skills/brain-query/SKILL|brain-query]], [[skills/brain-health/SKILL|brain-health]], [[skills/brain-review/SKILL|brain-review]], [[skills/brain-notes/SKILL|brain-notes]].
