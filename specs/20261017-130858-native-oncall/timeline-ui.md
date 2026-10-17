# Schedule timeline (2026-10-17)

The operator asked on 2026-10-17 for the Datadog-style schedule calendar in place of the "Next 14 days"
list on the On-call tab. This note records what changed and why.

## The reference

A grid with a label column on the left and one column per day across the top (month names spanning their
days, then "Monday 29"). Each column is a 24-hour span. Rows: **Final schedule** (bold), one row per layer
(calendar icon and layer name), and **Overrides** (person icon). A shift is a rounded colored bar placed
and sized by its start and end, so 09:00 to 17:00 fills a third of a day column and a week-long shift
spans the week. A bar shows initials, or the full name when wide. One color per person, the same in every
row. Past shifts are faded. A red vertical line with a dot crosses all rows at now. Clicking a bar opens
a popover: name, "From", "To", and an Override button.

## What changed

- **Server:** `GET /o/:slug/oncall/native/schedules/:id/timeline?from&to` (member-readable, at most 31
  days, default the current week, Monday start, in the schedule zone). It returns `final` (merged, gaps
  included), each layer on its own (the engine run on that layer alone, no overrides, unmerged so shift
  boundaries show, gaps omitted) and the override rows touching the window. See `contracts/http.md`.
- **Web:** `ScheduleTimeline.tsx` and the pure `timeline.ts` in `libs/org-ui/src/features/oncall/`
  replace the shifts list. The overrides list and form stay below it. Prev, Today, Next and a 1 week or
  2 weeks toggle move the window.
- **Edge:** one proxy allow-list row for the new route.

## Decisions

- **Positions come from real time**, not from 24-hour columns. A day with a daylight saving change is
  23 or 25 hours, so its column is narrower or wider and every bar still lines up with its day. Day
  columns are labeled by the local date in the schedule zone.
- **Colors** are the dataviz tokens `--viz-1` to `--viz-8`, which already carry light and dark values.
  A hash of the person's id picks the slot, so a person has the same color on every visit and in every
  row. Two people can share a color; the name or initials on the bar is what identifies them.
- **Details open in a card under the calendar**, not a floating popover. The calendar sits in a box that
  scrolls sideways on a narrow screen, and a floating popover inside it would be clipped or force a
  second scrollbar. The content is the one the reference shows.
- **Override from a shift:** the button prefills the existing override form with that window in the
  schedule zone (a running shift starts at now; a finished one has no button). The self rule is
  unchanged: a member can only cover for themselves, an admin for anyone, and the server enforces it.
- **Accessibility:** every bar is a button with a spoken label (person and times), and a List view
  toggle shows the same segments as text.
