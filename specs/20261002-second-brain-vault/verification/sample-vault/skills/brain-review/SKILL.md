---
name: brain-review
description: "Runs a periodic review of the Company second brain: what was learned, what matured, what is contested, and which improvements are open and old. Use for a weekly or monthly review, or when someone asks what changed in the brain since a date."
---

# Run a periodic review of the brain

A review answers four questions for a period (a week, a month, or since a given date).

## 1. What was learned

Read `log.md` from the top (over the connector: `brain_recent_changes`, which returns the newest entries as data; `brain_read` on `log.md` returns the page in parts). Take the entries inside the period with the action `learned`, `recorded` or `added by a person`, and the `reviewed` entries for incidents. For each new lesson, give its title, its lens, the incident it came from, and one quoted finding.

## 2. What matured

In the same period, entries with `supported again` or `refined` are lessons that gained support or sharper wording. Open each lesson and report its maturity now. A lesson that moved from seedling to growing, or from growing to established, is worth naming.

## 3. What is contested or weakened

Read the first two sections of `health.md`: contested lessons, and lessons resting on withdrawn evidence. Also take log entries with `contested`, `evidence withdrawn`, `replaced` or `retired`. For a contested pair, state both positions and the evidence each rests on. Do not pick a side without evidence.

## 4. Which improvements are open and old

Read the last section of `health.md` and the pages under `improvements/` with `status: open`. Report them by priority (`p1` first), with owner and age. An open `p1` with no owner is the first thing to raise.

## The write-up

Keep it short: four headings matching the questions, each with a few lines, every claim followed by the page path. End with at most three things for people to do. If you are working in a downloaded vault, save the review as a note under `notes/`, for example `notes/Review 2026-10.md`, and link the pages you cite. Never write it into a generated folder.
