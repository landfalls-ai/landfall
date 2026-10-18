# UI component contracts

All in `libs/warroom-ui/src/ds/` and exported from `ds/index.ts`, unless noted. Every component
renders under `react-dom/server` (the repo's test mode) and is covered by a string-render test that
asserts its roles and ARIA attributes. Three cross-cutting rules (research R1, senior review 1-3, 14):

- **No portals.** Tooltip, Popover, InfoTip, Drawer and Modal render their Radix `Content` in place,
  so a `defaultOpen` render shows the content in a string render and existing open-Modal assertions
  keep passing. Radix positions popper content with a fixed strategy, so in-place content is not
  clipped by `overflow: hidden` ancestors.
- **Self-providing Tooltip.** `ds/Tooltip` wraps itself in a Radix `TooltipProvider` when no
  `TooltipRoot` is mounted; `TooltipRoot` mounts once in `apps/web/src/App.tsx` and once in
  `apps/edge/src/panel/ui/App.tsx` so the shared skip-delay applies inside the apps.
- **Refs.** `Button`, `LinkButton` and `IconButton` forward refs so they work as `asChild` triggers.
- **Edge prose rule.** InfoTip and Popover content carry `data-explains`, satisfying Edge
  `no-prose.spec.tsx` (prose over 140 characters inside `[data-explains]` or `[data-content]`).

## Tooltip
```tsx
<Tooltip content="Refresh now" side?="top|bottom|left|right">{trigger}</Tooltip>
```
Text only, one line. Opens on hover (500 ms) and keyboard focus; instant for neighbours once one is
open (Radix `Tooltip.Provider` `skipDelayDuration`). Never the only place information lives. Used for
icon-only buttons and truncated text.

## IconButton (changed)
```tsx
<IconButton label="Refresh now" onClick={...} danger?>{icon}</IconButton>
```
`label` is required: it sets `aria-label` and the Tooltip.

## InfoTip
```tsx
<InfoTip label="About the admission gate">Findings wait until enough people agree.</InfoTip>
```
A 16 px "i" `<button aria-label={label} aria-expanded>` in a 24 px hit area (44 px under
`pointer: coarse`). Opens on hover after 300 ms (mouse only), on focus and on click; a click pins it
open; Esc closes and returns focus to the button; the pointer can move into the bubble without it
closing. Body at most 40 words; longer content passes `learnMore={href}`. Must never hold an error, a
required format, a destructive consequence or a nothing-was-sent state.

## Popover
```tsx
<Popover trigger={<button/>} label="Incident state" align?="start|end">{content}</Popover>
```
Click to open, Esc and outside click close, focus returns. Used for the room's state pill, the
canvas time chip, filters and legends.

## Drawer
```tsx
<Drawer open onOpenChange title="New maintenance window" size?="sm|md|lg"
        footer={<><Button>Cancel</Button><Button variant="primary">Create</Button></>}>
  {form}
</Drawer>
```
Radix Dialog anchored to the end edge (sm 420, md 520, lg 720 px), focus trap and restore, labelled by
its title, sticky footer with Cancel and one primary. Full-screen sheet under 720 px.

## Modal (changed)
Same props as today plus required `label` when `title` is not a string. Built on Radix Dialog: focus
trap, focus return, Esc and overlay click close.

## Tabs
```tsx
<Tabs items={[{ id, label, badge?, href? }]} value onChange? variant?="line|segmented"
      overflow?="scroll|more" aria-label="Settings sections" />
```
With `href`: a `<nav>` of links with `aria-current="page"`. Without: `role="tablist"` with
`role="tab"`, `aria-selected`, roving tabindex, Arrow, Home and End keys (pure `nextTabIndex` is unit
tested). `overflow="scroll"` scrolls the row with edge fades and keeps the active tab in view;
`"more"` moves what does not fit into a Menu.

## EmptyState
```tsx
<EmptyState title="No maintenance windows" hint?="Silence alerts during planned work." action?={...} compact? />
```
`hint` at most 120 characters (unit-tested guard).

## Field, Choice, Notice
```tsx
<Field label="Mobile number" hint?="Start with + and your country code." info?={...} error?>{input}</Field>
<Choice type="radio|checkbox" name checked onChange label info?={...} />
<Notice tone="info|warning|danger">No channel connected, so this is recorded in the room and not delivered.</Notice>
```
Field: label, then control, then at most one hint line, then error. Choice: control and label on a
`20px 1fr` grid. Notice: icon plus one line, for text that must stay visible.

## DataTable
```tsx
<DataTable columns={[{ id, header, cell, priority: 1|2|3, align? }]} rows rowKey
           onRowClick? rowActions?={(row) => MenuItemSpec[]} empty={<EmptyState/>} label />
```
The first column is the human-readable name. Row actions sit in a ⋯ Menu in the last column, always
visible on coarse pointers. Container queries hide priority-3 columns under 640 px and stack rows as
label-value pairs under 480 px. Wide tables scroll inside their own container.

## PageHeader v2 (`libs/org-ui/src/features/shared/PageHeader.tsx`)
```tsx
<PageHeader title info?={<InfoTip/>} meta? primary?={ActionSpec} secondary?={[ActionSpec?, ActionSpec?]}
            overflow?={MenuItemSpec[]} />
```
One `h1` per page. The tuple type caps visible secondary actions at two. Existing `actions` prop kept
for one release as a pass-through so pages migrate one at a time. `SectionHeader` renders an `h2`
with an optional InfoTip and one action.

## SettingsLayout and SaveBar (`libs/org-ui/src/features/shared/`)
```tsx
<SettingsLayout groups={[{ label, items: [{ id, label, href }] }]} active>{section}</SettingsLayout>
<SaveBar dirty saving onSave onDiscard />
```
A grouped section nav (176 px) beside the section; under 960 px of content the nav becomes a menu
button. SaveBar is sticky and appears only when `dirty`.

## Shell (`apps/web/src/shell/`)
- `railWidth.ts`: `getRailMode()`, `setRailMode(mode)`, pure `resolveRailExpanded(stored, width, inRoom)`.
- `AppRail.tsx`: groups (Operate: Home, Incidents, On-call; Know: Integrations, Company second brain,
  Architecture; Admin: Settings); the avatar opens a Menu with Your settings, theme, switch organization
  and sign out. Under 720 px: Home, Incidents, On-call and More; More opens a bottom sheet with the
  rest and the avatar items. Icon-rail items use Tooltip for their labels.
