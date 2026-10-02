---
name: brain-health
description: "Reads the health report of the Company second brain and explains each item and what would resolve it. Use when someone asks what in the brain needs attention, which lessons are shaky, or what to clean up."
---

# Check the brain's health

`health.md` is produced by rule when the vault is generated. No model wrote it. It has six sections, and a section with nothing in it says so.

## The six rules

| Section | What the rule found | What resolves it |
|---|---|---|
| Contested lessons | An active lesson that another active lesson contradicts or replaces. | A later incident that supports one side, or an administrator retiring the one that no longer holds. |
| Lessons resting on withdrawn evidence | An active lesson with a finding that was withdrawn. | New admitted findings, or retiring the lesson if what remains does not carry it. |
| Seedlings older than 30 days | A lesson one incident supports, never confirmed since. | A second supporting incident, the lesson helping later, or retiring it. |
| Pages nothing links to | A content page no other content page links to. | A later incident touching the same resource or lesson. Often expected for inventory-only resources. |
| Resources assumed from one incident only | A resource known from a single incident. | A second incident, an inventory pass, or a document that names it. |
| Improvements open for more than 30 days | A recommendation nobody closed. | Someone doing it and marking it done, or dismissing it with a reason. |

## Steps

1. Read `health.md` (over the connector: `brain_read` with the path `health.md`; if the result says `truncated`, read the rest with the `nextOffset` it gives as `offset`).
2. For each listed page, open it and read why it was picked out: the contradicting lesson, the withdrawn finding, the age.
3. Report per section: how many items, the two or three that matter most, and the resolution the report names.
4. Recommend, never act. Retiring or correcting a lesson is done by an administrator in Landfall. Closing an improvement is done by the person who owns it.

## What not to do

- Do not edit a generated page to "fix" an item. The edit is lost on the next download and changes nothing in Landfall.
- Do not treat an empty section as a problem. "Nothing here." is the good outcome.
