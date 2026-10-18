# UI component contracts

All in `libs/warroom-ui/src/ds/` and exported from `ds/index.ts`, unless noted. Every component
renders under `react-dom/server` (the repo's test mode) and is covered by a string-render test that
asserts its roles and ARIA attributes. Cross-cutting rules (research R1, senior review 1-3, 14, and
the Phase 1 pre-merge review, findings 2, 3 and 6):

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
- **Esc and nested layers.** Radix dismisses Esc at the document, in the capture phase, so a
  hand-rolled layer inside a Radix layer would lose the key to the Radix layer first (a Menu open
  inside a Drawer would close the Drawer and its form). A hand-rolled layer inside a Radix layer
  must be marked, and must close itself on Esc: a ds `Menu` list is `.ds-menu`; `SidePanel` and the
  room header's severity, resolve and category popovers carry `data-ds-layer` while open.
  `Modal`, `Drawer` and `Popover` pass `escapeThisLayer` (`ds/layers.ts`) as `onEscapeKeyDown`,
  which yields when the key's target is inside a marked layer that sits inside this layer's own
  content (`escapeThisLayer(event, contentElement)`: a marked ancestor, such as the SidePanel a tip
  sits in, does not count). A hand-rolled layer inside a ds Radix layer still gets the key first.
  Otherwise the Radix layer closes and stops the key, so a
  hand-rolled layer around it (the Connect `Dialog`, a SidePanel, the docked Architecture aside)
  does not close too. Any new hand-rolled layer that can sit inside or around a Modal, Drawer or
  Popover follows the same rule.
- **Disabled means unavailable, busy means in progress, and they look different.** `disabled` is a
  dashed outline with no fill: "you cannot do this yet" (a title not typed, a form with errors).
  `<Button busy>` sets `disabled` and `aria-busy="true"`, and the button keeps its variant's fill,
  dimmed, with a progress cursor: "this is happening". Use `busy` for the flag a request sets
  (`saving`, `submitting`, `isPending`) on the button that started it, and keep `disabled` for
  every other reason, together when both apply (`disabled={!title} busy={saving}`). A Cancel or
  Discard that is blocked while something saves stays `disabled`. Plain `<button type="submit">`
  and `.button` elements in `apps/web` get the same look from `aria-busy`.
- **A Drawer opens with focus on its title.** The title is `tabIndex={-1}` and focused on open, so
  the dialog's name is read once and Tab goes to the first control in the body. Radix's default
  (the first tabbable element) is the close button, which a screen reader announces before
  anything else and which the first Enter would press.

## Chip and Badge tones
`Chip` and `Badge` share the tone names; `warning` is amber (`--warn`) on both, because every
warning in the product is a caution (stale, not configured, waiting, degraded, record only).

## Tooltip
```tsx
<Tooltip content="Refresh now" side?="top|bottom|left|right">{trigger}</Tooltip>
```
Text only, one line. Opens on hover (500 ms) and keyboard focus; instant for neighbours once one is
open (Radix `Tooltip.Provider` `skipDelayDuration`). Never the only place information lives. Used for
icon-only buttons and truncated text.

## Button
```tsx
<Button variant?="primary|outline|ghost|danger" small? busy? disabled?>Save</Button>
```
`busy` is the in-progress state described under the cross-cutting rules: it implies `disabled`, adds
`aria-busy`, and keeps the variant's fill.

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
closing. Body at most 40 words, with a development warning that works in the browser too (shared
`inDevelopment`, `ds/dev.ts`); longer content passes `learnMore={href}`. Must never hold an error, a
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
its title, sticky footer with Cancel and one primary. Full-screen sheet under 720 px. Opens with focus
on its title, not the close button. Esc yields to a marked layer inside it.

## Modal (changed)
Same props as today plus required `label` when `title` is not a string, and an optional
`description` (rendered as Radix `Dialog.Description`, so the dialog is described by it; ConfirmDialog
passes its message here). Built on Radix Dialog: focus trap, focus return, Esc and overlay click close.

## Tabs
```tsx
<Tabs items={[{ id, label, badge?, href? }]} value onChange? variant?="line|segmented"
      overflow?="scroll|more" aria-label="Settings sections" />
```
With `href`: a `<nav>` of links with `aria-current="page"`. Without `onChange` a plain left click
goes through the host's client-side navigation (`handleLinkClick`; the More menu through
`navigateTo`), never a page load; with `onChange` the caller owns the URL, and only a plain left
click calls it (a modified or middle click opens the link natively and changes nothing here). Without `href`:
`role="tablist"` with `role="tab"`, `aria-selected`, roving tabindex, Arrow, Home and End keys (pure
`nextTabIndex` is unit tested). `overflow="scroll"` scrolls the row with edge fades and keeps the
active tab in view; `"more"` moves what does not fit into a Menu, rendered as a sibling of the
tablist (not inside it), and hides the row until it has measured so the first paint is the final
one.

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
The first column is the human-readable name; in a log (the audit log) the row header is the time, which is that table's subject. Row actions sit in a ⋯ Menu in the last column, always
visible on coarse pointers. The open list is `position: fixed` inside a sticky cell, which is its own
stacking context, so the opening row's actions cell is lifted (`z-index: 3`) while its menu is open;
without that the cells of the rows below paint over the list. Container queries hide priority-3 columns under 640 px and stack rows as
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
button. SaveBar is sticky and appears only when `dirty`; under 720 px it sticks above the phone bar
(`bottom: var(--phone-bar-h)`), and its Save is `busy` while saving.

## Shell (`apps/web/src/shell/`)
- `railWidth.ts`: `getRailMode()`, `setRailMode(mode)`, pure `resolveRailExpanded(stored, width, inRoom)`.
- `AppRail.tsx`: groups (Operate: Home, Incidents, On-call; Know: Integrations, Company second brain,
  Architecture; Admin: Settings); the avatar opens a Menu with Your settings, theme, switch organization
  and sign out. Under 720 px: Home, Incidents, On-call and More; More opens a full-screen sheet (a Drawer
  with a title bar and a close button, `inset: 0` under 720 px) with the rest and the avatar items.
  Icon-rail items use Tooltip for their labels.
