# Landfall web app: system-level design review

**Headline.** Pages do not fit because the shell never gives width back and each page invents its own layout. They say too much because nowhere else exists for an explanation: no InfoTip, Tooltip, Tabs or EmptyState. The cure is one shell rule plus about ten shared primitives; after that, page work is mostly deletion.

## 1. Diagnosis

1. **The rail never yields.** Default expanded, stored as a boolean (`apps/web/src/shell/railWidth.ts:12-21`); the only breakpoint is 720px (`shell.css:296`). At 1024 it takes 196px, 19% of the screen (`home-1024`, `warroom-188-1024`).
2. **The war-room canvas has no floor.** `.wr-canvas` has `min-width: 0` (`libs/warroom-ui/src/warroom/warroom.css:1125-1128`); chat is `flex: 2 1 460px; min-width: 380px` (`:407-411`). A dragged chat width is saved in px, clamped to 70% of the window with the rail not subtracted (`state/chatLayout.ts:26-28`), applied inline (`RoomPanel.tsx:397`). Saved on a big monitor, it leaves a canvas of about 210px at 1024: widgets 165px wide, one word per line, wall clipped 733 in 228. Stacking starts only at 700px (`warroom.css:2333`).
3. **Seven breakpoints, no tokens, containers barely used.** 720, 700, 640, 480, 860, 900, 1100; `@container` in six rules only. Things collapse against the window at different widths: at 390 the Integrations detail overlays the catalog (`integrations-390`).
4. **Eight destinations cannot fit a bottom bar.** Eight 44px links plus org mark and avatar (`shell.css:116, 296-364`) measure 440px in a 390 viewport; 9px labels overlap, Settings is cut, "Your settings" is unreachable (`home-390`). The avatar just navigates to that same link (`AppRail.tsx:216-223`).
5. **Two title systems, two h1s.** `OrgDashboardPage` renders the sticky `PageHeader` (16px, `ds.css:252-274`) for every org tab. Second brain, Architecture and Beacon add eyebrow, 26px h1 and description (`GrandboPage.tsx:274-288`, `ArchitectureMapPage.tsx:693-707`, `BeaconSettings.tsx:113`), and every settings card has its own h1 (`styles.css:41`): about 150px of title before content (`brain-map-1440`).
6. **Page-in-a-card plus a 720px clamp.** `.card` is the 400px sign-in card (`styles.css:32`, 2rem padding), used at 56 sites. `org.css:47-53` clamps every `.card` under `.od-main` to `--form-max` 720px (`tokens.css:28`), contradicting the "fluid" comment at `tokens.css:17-22`; two pages escape with inline `maxWidth: 'none'`. So On-call, Settings and Your settings leave the right half of 1440 empty (`oncall-1440`, `settings-governance-1440`) while Audit log is full width (`settings-audit-1440`).
7. **Sign-in-era global selectors leak in.** `input { width: 100% }` (`styles.css:122`) exempts checkboxes only (`:136`), so every radio stretches: the Governance misalignment (`libs/org-ui/src/admin/AdmissionPolicyConfig.tsx:95-111`; same markup in `MaintenanceWindowsConfig`, `RetractionDeliveryConfig`, `ConnectAssistantPage`). Global `form` and `label` rules (`:110-120`) cause the tight label-to-field rhythm.
8. **Mid-word breaks.** `.muted.small { word-break: break-all }` (`styles.css:104-108`, line 107) hits 93 helper lines ("ev erything", "immedia tely"). `second-brain.css:260` already works around it.
9. **No help, tab or empty-state primitives.** About 220 native `title=` attributes fail on touch and keyboard. Tabs are five hand-rolled systems (`.od-tabs` `org.css:15-39`, `.wr-subtabs` `subtabs.css:4-76`, `.sb-view`, `.sb-chips`, `.gov-chips`) with no tab roles; Settings has 9 and overflows at 1024 ("Audit log" cut). `Menu` is used twice, `SidePanel` once; `Modal` has no focus trap or label (`ds/Modal.tsx:11-33`). 191 raw `<button>`s, 293 `.muted` paragraphs.
10. **Three button systems, bad disabled state.** `.ds-btn` (`ds.css:18-79`), global `button[type='submit']` (`styles.css:170-195`), `.button-secondary` (`:204`). Disabled is opacity 0.5 to 0.55 on black (`ds.css:43-46`, `styles.css:192`): a mid-grey pill identical to a quiet secondary (`settings-sso-1440`, `oncall-1440`). Save is black on Contact, grey elsewhere.
11. **Status semantics collapsed with the palette.** The warning slot is neutral grey (`tokens.css:7-8, 57`). `severityTone` gives sev1 red, sev2/3/4 grey (`ds/Badge.tsx:24-29`), so SEV2 and SEV3 look alike, and "Open 4" is grey (`org.css:89-91`). `--t3` (#9a9a9a, about 2.8:1 on white) styles every helper line. Home lists severity as sev3, sev2, sev4 (`Object.keys`, `OrgDashboardPage.tsx:196`); the declare dialog uses SEV1 to SEV4.
12. **No type scale, no control hierarchy.** 40 distinct `font-size` values, 13 between 9px and 15px (12px 132 uses, 11px 121, 13px 88, 12.5px 74). Controls per screen: Integrations 30, Marketplace 38, Architecture 33 (20 text Edit/Delete for 10 rows). The room header has six status indicators and five actions, the empty canvas toolbar seven controls (`CanvasToolbar.tsx:76-129`): about 240px of chrome above the first widget at 1440 (`warroom-empty-canvas-1440`).

## 2. Layout and responsive spec

**Breakpoints.** Viewport queries serve the shell only; everything inside uses container queries. Keep 720 (already the flip in six media queries, `.wr-root` among them); delete 640, 700, 860, 900, 1100 as pages migrate. Define them once in `ds/breakpoints.ts` (CSS variables do not work in media queries).

| Name | Width | Shell |
|---|---|---|
| phone | under 720 | bottom bar |
| compact | 720 to 1279 | icon rail, 56px |
| regular | 1280 to 1599 | expanded rail on pages, icon rail inside a room |
| wide | 1600 and up | expanded rail everywhere |

Against targets (content width, page / room): 1366x768 gives 1170 / 1310 and only about 650px of height, so room chrome must be 140px or less (today 240). 1536x864 gives 1340 / 1480, 1440 gives 1244 / 1384. At 1024 the room has 968, barely holding canvas 520 plus chat 380, so rooms go one-pane under 960.

**Rail.** Persist `auto` (default), `expanded`, `collapsed`; `auto` follows the breakpoint, an explicit choice wins. In the icon rail drop the 9px label (`shell.css:157`) and use Tooltip. Group the nav: Operate (Home, Incidents, On-call), Know (Integrations, Company second brain, Architecture), Admin (Settings). Move Your settings, theme, organization switch and sign out into an avatar Menu: seven rail items. Phone: bottom bar of Home, Incidents, On-call, More (48px targets); More opens a Drawer sheet with the rest. Use `100dvh` (`shell.css:20,25`, `org.css:7`). The contact banner (`contact.css:71-91`, fixed, z-index 40 like the rail) must clear the bottom bar.

**Page widths.** Three kinds.
- Workbench (war room, second brain map and wiki, architecture graph): fills the viewport, panes scroll inside.
- Collection (Home, Incidents, Integrations, Marketplace, Audit log): fluid up to `--page-max: 1600px`, left-aligned.
- Settings: `SettingsLayout`, 220px section nav on the left, sections as two-column rows (title plus InfoTip in 240px, fields at most 560px). That uses the right half; wide data (audit, members) breaks out to full width.

**Header rule.** One title system, the PageHeader bar: no eyebrow, in-body h1 or description. In-body headings are h2 `SectionHeader`. Actions: one primary, at most two secondary, the rest in an overflow Menu (secondaries join it under 720). One filled primary per region: shell header, plus one per form or drawer footer.

**War room.** Make `.wr-body` a size container. From 960 up: two panes, canvas `flex: 1 1 520px; min-width: 520px`, chat width stored as a fraction of the container (min 340px, max container minus 520px). Under 960: one pane with a Canvas / Chat switch in the strip and the rail collapsed. Header: back, title, one combined Badge (severity plus status), one context primary (Start investigation, Resolve or Reopen), overflow Menu (Share, Classify, Investigate again, Stage). The toolbar becomes one "View" popover (window, live, interval, compact, share arrangement) plus an inline Refresh.

**Container queries.** Cards and widgets set `container-type: inline-size`: under 280px stack and hide secondary meta; 280 to 480 compact; above 480 full. KPI row `repeat(auto-fit, minmax(160px, 1fr))`, four tiles at most so five never wrap 4+1 (`home-1024`); Overview panels `minmax(min(100%, 300px), 1fr)` to end the orphan fourth card (`home-1440`).

**Scroll.** No horizontal page scroll at 320px (WCAG 1.4.10): `min-width: 0` on every flex and grid child, never `overflow-x: hidden` on body as a patch. Tables sit in `.ds-table-scroll` with sticky header and first column.

## 3. Shared components

All in `libs/warroom-ui/src/ds/` unless noted. Hand-rolled like `Menu.tsx`, no new dependency; overlays use the native Popover API so `overflow: hidden` cards cannot clip them.

- **InfoTip** (new). `<InfoTip label="About this setting" variant="tip|popover" learnMore?>{ReactNode}</InfoTip>`. A 16px "i" `<button>` in a 24px hit area (44px on `pointer: coarse`). Opens on hover (300ms), focus, click or Enter; click pins; Esc closes and returns focus. Content is hoverable, persistent, in a polite live region (toggletip, WCAG 1.4.13). A tip is 1 to 2 lines; longer becomes a popover with a docs link. Replaces most `.muted` paragraphs, "How to read this", the KPI exclusion note. Never holds required format, errors or consequences.
- **Tooltip** (new). `<Tooltip content="Refresh now"><IconButton/></Tooltip>`. Text only, one line, 500ms delay, instant for neighbours. `IconButton` gets a required `label` setting `aria-label` and the tooltip. `TruncatedText` shows it only when `scrollWidth > clientWidth`. A codemod replaces the `title=` attributes (`Menu.tsx:145-146`, `AppRail.tsx:105` set both today).
- **Tabs** (new; replaces `.od-tabs`, `.wr-subtabs`, `.sb-view`). `<Tabs items={[{id,label,badge?,href?}]} value onChange variant="line|segmented" overflow="scroll|more" aria-label />`. With `href`: a `<nav>` of links with `aria-current="page"` (URL-driven Settings and Integrations). Without: `tablist`/`tab`/`tabpanel`, roving tabindex, Arrow/Home/End. `scroll` adds edge fades and scrolls the active tab into view; `more` moves overflow into a Menu.
- **EmptyState** (new; replaces `.od-empty`, `.wr-wall-empty`, `.sb-note`, grey "No x yet"). `{ title; hint?: string (max 120 chars, test-enforced); action?: ReactNode; compact? }`. Where an inline form exists today, the action opens a Drawer.
- **PageHeader** (extend `libs/org-ui/src/features/shared/PageHeader.tsx`). `{ title; info?: ReactNode; meta?: string; primary?: ActionSpec; secondary?: [ActionSpec?, ActionSpec?]; overflow?: MenuItemSpec[]; back?: string }`; the tuple type enforces the cap. Add `SectionHeader` (h2, info, one action). `.wr-header` reuses them.
- **DataTable / ListRow** (new). `{ columns: {id; header; cell; priority: 1|2|3}[]; rows; rowKey; primaryAction?(row); rowActions?(row): MenuItemSpec[]; empty: EmptyStateProps }`. One inline action at most, shown on hover and focus-within; the full set is always in a kebab Menu (visible on coarse pointers). First column is the human name. Container queries hide priority 3 under 640px and stack rows under 480px. Replaces Incidents' two-line cards, Architecture's 20 text buttons, Members, Connected assistants (group the five identical rows with a count), Audit log, Marketplace.
- **Drawer** (extend `ds/SidePanel.tsx`; fix `ds/Modal.tsx`). `placement="end"`, `size sm|md|lg`, focus trap and restore, `aria-labelledby`, sticky footer (Cancel plus one primary), full-screen sheet under 720. Replaces always-open forms: On-call Create schedule and Test rules, Maintenance New window, Members invite. Modal gains the same trap and label.
- **SettingsLayout and SaveBar** (new, `libs/org-ui/src/features/shared/`). Nav grouped Organization (General, Members, Security and SSO), Incident handling (Maintenance windows, Governance, Workflows, Beacon and Investigation merged), Records (Audit log). `SettingsSection` rows; a sticky `SaveBar` only when dirty; danger zone last. Under 1100 the nav becomes Tabs. Removes `org.css:47-61`.
- **Field, Choice, Notice** (new). `Field {label; hint?; info?; error?}` fixes the rhythm and retires global `label` and `form` rules. `Choice` lays a radio or checkbox out as a `20px 1fr` grid, so the Governance bug cannot recur. `Notice` is icon plus one line (`info|warning|danger`) for must-stay-visible consequence text.

## 4. Visual polish rules

- **Type scale, six sizes:** 11 (uppercase labels only), 12 (meta, chips), 13 (body, controls), 15 (section titles), 18 (page and dialog titles), 28 (KPI numerals). Weights 400 and 600. Nothing under 11px; a codemod retires 9, 9.5, 10, 10.5, 11.5, 12.5, 13.5, 14.5.
- **Spacing, 4px base:** label to field 4, field to field 16, section to section 32, card padding 16 (not 2rem, `styles.css:32`).
- **Buttons: one component, three variants** (primary, secondary, tertiary; danger is a red secondary). Heights 32, small 28, 44 on coarse pointers. Retire `.button`, `.button-secondary`, global `button[type='submit']`. Disabled never uses opacity on a fill. Prefer no disabled primary (SaveBar, validate on click). If unavoidable: `aria-disabled` (stays focusable), dashed `--bd` border, transparent fill, `--t3` text, Tooltip with the reason. Dashed reads "unavailable"; a grey pill reads "secondary".
- **Badge budget:** three indicators per row or header at most (status, severity, one contextual). Chips are for state, not provenance ("Alertmanager", "Bundled"). If every row shows the same value ("Unclassified", "unconfirmed") render nothing and move it to a filter or header.
- **Monospace** only for ids, hashes, queries, code and tabular numbers: not prose in widget bodies ("Phase: gave up"), not dates (`org.css:145-149`; use `tabular-nums`).
- **Severity and status:** one `severity.ts`, order SEV1 to SEV4 then unknown, used by every list, count, filter and menu. Encode colour, shape and text: add a real amber `--warn` (grey cannot carry caution); SEV1 red filled, SEV2 amber filled, SEV3 outlined, SEV4 dim. Six statuses at most, each a dot shape plus label.
- **Contrast:** `--t3` to #6f6f6f light (about 5:1) and #8c8c8c dark (today about 3.6:1). Replace hex fallbacks at `subtabs.css:91, 101` with tokens.

## 5. Text policy

| Category | Decision |
|---|---|
| Page description under a title | Delete. If orientation is truly needed, one InfoTip by the title, 25 words at most. |
| Section intro paragraph | Delete when it restates the heading (most). Else InfoTip on the SectionHeader. |
| Field hint | Visible only for required format or a hard constraint, one line, 12 words at most; the why goes to an InfoTip on the label. Placeholder is an example, never a label. |
| Empty state | Title, one sentence of 15 words at most, one action. |
| Consequence or "nothing is delivered" warning | **Must stay visible** as a Notice by the control, 20 words at most. |
| Legal or security notice | Once, at the point of use, one line; detail in InfoTip. Never repeated per card (Vendor Status Watch and Workflows repeat one sentence 4 times). |
| Provenance ("from: a document since removed", "observed 15d ago") | Hidden by default: hover, detail panel or InfoTip. Visible only if it changes the next action. |
| Not-yet-available disclaimer | Disabled-reason Tooltip, or a Notice if it affects a decision ("Calls and texts are not sent yet. Pages use your next method."). |
| Jargon (claims, corroborators, product floor) | Plain words in the visible label ("Evidence needed", "People who must confirm"); definition in an InfoTip. |
| Usage hints (composer footer), counters, status lines | Placeholder text or a "?" popover; keep a number only where it acts (tab badge, filter). Delete the permanent footer. |

**Always visible:** errors and validation; required formats; destructive consequences and confirmations; "nothing was sent or delivered" states (Comms with no channel); the suggest-only label on remediation, shortened to a standing "Suggested only. Apply outside Landfall."; comms approval state; each governance mode as a label (Enforcing, Report-only, Off, with explanations in InfoTips); secret handling ("never shown again") at the field.

**Hard budget:** no visible paragraph over 20 words; one helper line per field and per section; InfoTip body 40 words at most, else a docs link; 120 words of helper text per default page view (today Governance 336, Improvements 302, Security 213, On-call 157). Enforce it with the review's audit script as a Playwright check per route.

## 6. Rollout order

| # | Item | Effort | Why here |
|---|---|---|---|
| 0 | Hotfixes: radio width (`styles.css:136`), `break-all` (`:107`), `--t3`, chat clamp with canvas floor (`chatLayout.ts`) | S | No dependencies |
| 1 | Tokens: breakpoints, type, spacing, `--warn`, `--page-max`, buttons, `severity.ts` | S | Later work reads them |
| 2 | Tooltip, InfoTip, `IconButton label` | M | Page fixes need somewhere to move text |
| 3 | Field, Choice, Notice | S | Homes must-keep text |
| 4 | Shell: rail `auto`, avatar Menu, phone bar, `100dvh` | M | Biggest "fit" win |
| 5 | PageHeader v2; drop figurehead titles and page-wide `.card` | M | Needs 2 |
| 6 | Tabs, EmptyState | M | Replaces five tab systems |
| 7 | Drawer, Modal fixes | M | Prerequisite to removing inline forms |
| 8 | DataTable / ListRow, then migrate six lists | L | Biggest density cut |
| 9 | SettingsLayout and SaveBar; drop the 720 clamp | L | Needs 3, 6, 7 |
| 10 | War-room layout, header, View popover | L | Needs 2, 6, 7 |
| 11 | Text-budget check and sweep | M | After 2, then continuous |

Effort: S under half a day, M one to three days, L three to six days.
