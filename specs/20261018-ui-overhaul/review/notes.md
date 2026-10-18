# Live review notes (app.landfalls.ai, 2026-10-18)

Env: operator's Chrome is full-screen at 1800x1008 CSS px (dpr 2). Window resize has no effect, so narrower
widths are tested in a same-origin iframe of fixed size. Metrics from an in-page audit script.

## Global
- Shell header shows page title + "+ Declare incident" on every page (good, single primary).
- Contact banner ("Tell us how to reach you when you're on call") floats bottom-center over content on every page.
- Sidebar: Home, Incidents, On-call, Integrations, Company second brain, Architecture, Settings, Your settings; avatar JH at bottom does nothing obvious. "Your settings" could live under avatar.
- Several pages wrap the whole page in a big card + eyebrow + H1 + description, duplicating the shell header (Second brain, Architecture).
- Settings-style pages clamp to ~720px leaving right half empty at 1440+ (On-call, Settings, Your settings).

## Home ("Overview") 1440: screens 1.6, buttons 2, words 312, helper 137 words in 4 blocks
- Header says "Overview", nav says "Home".
- "Replay the guided demo" card at top with 4-line paragraph for a returning user. Prime space spent on a one-time feature.
- KPI row: MTTR, MTTA, Open(grey!), Resolved(green), Total. Open is the actionable number and is the quietest.
- "4 demo/self-monitoring incidents are excluded from these totals." loose helper line -> tooltip on KPI row.
- By severity / By status: a full row for 3+3 numbers; severity unsorted (sev3, sev2, sev4).
- Four lists: Happening now / Recently settled (5 identical "LabCheckoutErrorRateHigh", no severity) / Suggested improvements (truncated, Priority chips + mono verbs) / What Landfall has learned (long paragraphs). At 1440 the 4th card wraps alone onto a new row (orphan); at 1800 it fits in 4 columns.

## Incidents 1440: screens 3.4, links 38, words 686
- Each incident = tall 2-line card. ~10 per screen.
- No filters, no search, no tabs (open/resolved/archived), no sort; open and archived mixed below the first 4.
- Every row shows "Unclassified" chip (severity unknown) - noise when all are the same.
- Row 2 repeats the title 2-3 times: source chip, "SERVICE"/"UNKNOWN" label, mono service name, description often == title.
- Status as colored text, date mono far right; no age ("3h ago"), no commander/responders, no severity color.

## On-call 1440: screens 1.8, buttons 11, inputs 11, helper 157 words in 8 blocks
- Lead line "Build schedules and escalation policies here. On-call comes from PagerDuty." contradictory.
- Four stacked sections (Schedules w/ inline create form, Escalation policies, Routing rules, Test rules form with 7 inputs) in a 720px column; right half empty.
- Each section opens with an explanatory paragraph. Empty states are plain grey text.
- "Create schedule" disabled grey pill; "Test rules" big always-open form should be a drawer.
- Footer warnings: "Automatic escalation has not been approved, so it is off." "Editing the default escalation policy ... ends the cur..."

## Integrations 1440: screens 1.9, buttons 30, helper 27 words
- Tabs: Integrations / Marketplace / Vendor Status Watch. Vendor Status Watch is also an integration card (duplicate entry point).
- Intro paragraph about credential wall -> tooltip.
- Right detail panel always open (Slack form shown though not selected?), ends with a 4-line "✦ Test validates live against the provider (approve on ✓); Save persists..." jargon note.
- Letter placeholders instead of logos for ~8 vendors (C, P, L, G, V, K, M, R).
- "10 configured · 23 available" floats top-right far from the grid.

## Company second brain 1440: screens 1.2, buttons 20, helper 100 words
- Shell header + eyebrow "INSTITUTIONAL MEMORY" + H1 + 2-line description = triple title, ~150px.
- Toolbar row: 5 view tabs (Map, List, Wiki, Architecture, Improvements) + search + 3 maturity chips + Download for Obsidian + Connect = 11 controls.
- "Architecture" view duplicates the Architecture sidebar page.
- "How to read this" permanent side panel of instructions -> legend popover.
- Map labels truncated ("WALKTHROUGH T048...", "Checkout origin c..."), much empty canvas.
- "Add context" button orphaned below the card.

## Architecture map 1440: screens 1.7, buttons 33
- Shell header "Architecture map" + eyebrow "WHAT THE INVESTIGATION ALREADY KNOWS" + H1 + 2-line description.
- Rows: name, type chip, "unconfirmed" chip (all rows), "observed 15d ago" chip, mono "from: a document since removed, a document since removed, ..." (repeated, truncated), Edit, Delete -> 20 text buttons for 10 rows.
- Tabs Map/Sources but "Map" is a list, not a map.

## Settings > General 1440: buttons 11 (9 tabs)
- 9 horizontal tabs: General, Members, Security & SSO, Maintenance windows, Governance, Workflows, Beacon, Investigation, Audit log.
- General holds one card (Guest join) whose description and toggle label say the same thing twice.

## Your settings > Profile 1440
- Header subtitle "jhonny · Landfall · Owner". Tabs Profile / Contact / Connected assistants / API keys.
- Display name field looks disabled (grey fill) but is editable; helper text fine. Save disabled until change (ok).

## GLOBAL BUG: mid-word line breaks
- Helper text breaks inside words: "ev erything" (Maintenance), "main-conte xt", "wou ld", "immedia tely", "thos e", "permi t" (Governance), "inte gration" (Workflows), "Pi ck" (Investigation). Looks like `word-break: break-all` (or overflow-wrap:anywhere) on a shared muted/hint class. Visible on many settings pages.

## Settings > Members 1440: screens 1.6, buttons 12  (PRIVACY: screenshot shows real emails, blur before publishing)
- Page leads with an "Invite your team" form (Email, Role, full-width grey "Send invitation"); then "Pending & recent" invitation cards (email, role · status, Revoke).
- No member table with name/role/last active; invites and members mixed as tall cards.

## Settings > Security & SSO 1440: screens 2.1, inputs 8, helper 213 words in 8 blocks
- Every card opens with a 2-3 line explanatory paragraph (SSO, Connect a provider, Email domains, SCIM, legacy Keycloak method).
- Labels sit tight under the previous field (label-to-field rhythm broken). Legacy method card should collapse under "Advanced".

## Settings > Maintenance windows 1440: screens 1.7, inputs 14, helper 72 words
- 3-line grey description; empty state "No maintenance windows configured."; then always-open "New window" form (half-width fields, radios with labels under them, 7 day checkboxes).
- Should be: list + "New window" button -> drawer.

## Settings > Governance (Admission gate) 1440: screens 2.4, inputs 17, helper 336 words in 13 blocks (worst text load)
- Radio group layout broken: radios float at x≈290-300 in the middle, labels far right, misaligned to each other.
- Heavy jargon (claims, corroborators, human in the chain, product floor, member corroborator). Table of bars per class with "locked" checkboxes.

## Settings > Workflows 1440: screens 2.3, buttons 16, helper 162 words
- Has its own H1 "Workflows" + description (other tabs use card titles) - inconsistent.
- One card per lifecycle stage; each repeats "Automatically queried when an incident reaches this stage." and the same 2-line "Suggests an action ... No ticketing integration is connected yet" note (4x identical).

## Settings > Beacon 1440: screens 3.0, words 929
- Eyebrow + H1 + 7-line paragraph + pixel avatar; then the full raw default system prompt as mono text with hard + soft wraps (ragged).
- Points to "Settings → Investigation" for the rest: Beacon and Investigation tabs split one concept.

## Settings > Investigation 1440: screens 1.2
- Description 3 lines; textarea; "0/20,000"; per-component sections helper; select + Add section; Save + "No version saved yet". Fine structure; merge with Beacon.

## Settings > Audit log 1440: screens 3.3, words 967
- Card is full width here (other settings tabs 720px) - inconsistent.
- Filters: From, To, Actor id (free text), Outcome, Incident id (free text), Apply (black), Export CSV, Export JSON.
- Rows are raw HTTP: "POST /o/landfall/incidents/<uuid>/edge/presence/heartbeat" - heartbeats and widget-data writes flood a log described as "security-relevant". No human-readable action, no pagination seen.

## Integrations > Marketplace 1440: buttons 38, screens 1.7
- Same vendor repeated per data kind (Datadog under Metrics AND Logs, each with its own Uninstall); "Bundled" chip on every card; names truncated ("Microsoft Az...", "AWS (Cloud...", "Remote..."); Setup guide + Uninstall on every card.
- Marketplace (installed) vs Integrations (configured) are two catalogs of the same vendors.

## Integrations > Vendor Status Watch 1440
- "No unresolved vendor status notifications." then a description line; each of 4 rows repeats "Vendor Status Watch is not turned on for your organization yet. Write to jhonny@landfalls.ai to turn it on." (4x). One banner would do.

## Second brain > List 1440: screens 1.8
- Group eyebrows are raw ids ("FROM AN INCIDENT: INCIDENT 01A06C1F", "OTHER: HYPOTHESIS-SEQ-CORE-API").
- Each item's body repeats its title as the first sentence. Toolbar wraps to 2 rows at 1440 (Show retired + Download + Connect).

## Second brain > Wiki 1440: screens 2.0, links 60
- 3 columns (tree / page / links+graph) inside the page card: tree titles wrap 4 lines. Note line "The wiki is written by the learning pass. This copy is from Oct 18, 2026." Find a page ⌘K.

## Second brain > Architecture 1440
- Graph is clear. Below it: 2-line legend + a 3-line instruction box "Select a resource or a dependency to see why..." -> should be the empty state of a detail panel.
- Two architecture surfaces: this graph, and the Architecture page's list with Edit/Delete. Merge.

## Second brain > Improvements 1440: helper 302 words in 11 blocks, 8 small targets
- 3-col cards: verb chip, title, DONE WHEN paragraph, From link, OWNER nobody yet · TRACKER no link yet · Edit, Mark done + Dismiss. Same data appears on Home.

## Architecture > Sources 1440
- Empty: "Nothing uploaded yet, so the map has no documents to cite." + Upload document. Fine but in-card + triple title.

## Your settings > Contact 1440: helper 79 words in 4 blocks
- "Contact details" + subtitle + another heading "How should we reach you when you're on call?" (double heading).
- Up/Down text buttons for ordering (6 buttons). Disclaimer "Calls and texts are not sent yet..." is important but long.
- Save button black here; grey (disabled) elsewhere - same component reads differently.

## Your settings > Connected assistants 1440: small targets 8
- 7 rows "An app calling itself Claude" (5 identical), meta line, red Revoke text each. Table with grouping wanted.

## Your settings > API keys: fine. Inline name + New key, revoked key listed.

## War room (empty room, Landfall 192) 1440
- Header wraps to 2 rows at 1440: back, LIVE, "Landfall 192 · OtelCollectorInternalDown", SEV3 proposed, open, Triggered → Converging, Unclassified, Classify / timer 02:39:59, Share ▾, Start investigation, Resolve. 6 status indicators.
- App sidebar stays expanded (≈160px) inside the room; canvas ≈ 530px, chat ≈ 490px at 1440.
- Sub-tab bar carries a truncated helper sentence per tab ("Beacon's widgets and the ones people pin from t...", "A draft b...", "Drafted from the room's current state · nothi...").
- Empty canvas still shows the full toolbar: WINDOW select + disabled "incident window" + LIVE checkbox + every 15s + Refresh now + "not refreshed yet · 0 live widgets" + Compact + Share arrangement.
- Two "Start investigation" primaries (header + empty state). Two "Resolve" (header + Status tab).
- Chat: Beacon idle, scope·12, search, Filter, avatars, mute, collapse. Composer hint chip + footer sentence "Mention @Beacon to ask; a question no one answers gets a reply; past incidents live in the Company second brain, not here."
- Postmortem/Comms/Status each repeat the incident title as an H1 under the header that already shows it, and end with a centered grey explanatory paragraph.
- Comms: "No channel connected, so this is recorded in the room and not delivered." is a must-keep warning (consequence).

## War room with content (Landfall 188, resolved, 4 widgets) 1440: small targets 12
- Header row 1: back, "Landfall 188 · LabCheckoutErrorRateHigh", SEV2 proposed, resolved, Triggered → Converging (stage says Converging on a resolved room), Unclassified, Classify; row 2: 00:09:14, Share, Investigate again, Reopen.
- Canvas ≈520px: 2-col masonry; widget bodies in monospace; Remediation widget body clipped at the bottom; two widgets are error cards ("The source could not be read: cluster-not-involved..." + Try again + Ask Beacon why); Suggestions widget prints "Blast radius: n/a — no action proposed · Undo: n/a — no action proposed".
- Measured clipping: wr-querygroup-body content 468px inside 213px boxes; wr-wall 733px inside 644px.
- Chat: long paragraphs with chips (supported by context, mysql/query), "1 query · <member> SHOW ▾", finding cards, "admitted by jhonny · Context tab", Beacon second-brain message, "4 widgets added to the canvas · show"; scope chips "Cluster lab ×", "MySQL shop-db ×" above composer.

## 1024 px pass
- Rail stays expanded (196px = 19% of width) at 1024. Nothing auto-collapses.
- Home: KPI row wraps 4 + 1 (Total alone full width). 2.1 screens.
- Incidents: 4 screens for the first page.
- Integrations: catalog collapses to one column of cards beside an always-open detail form; 4.1 screens.
- Second brain: title block + toolbar fill 40% of the first screen; map below the fold.
- Settings tab bar overflows: od-tabs 837 > 780, "Audit log" cut off at the right edge, no scroll cue.
- WAR ROOM 1024 (worst): canvas column ≈210px. Toolbar stacks vertically (WINDOW, input, LIVE, every 15s, Refresh now, Compact, "Share arrangement" on 2 lines); widgets 165px wide with mono text one word per line; tab bar cut ("Postmorte"); header wraps to 2 rows; chat takes ~60%; canvas 5.1 screens tall; wall clipped 733 > 228.

## 390 px (phone) pass
- Bottom bar: 8 destinations + logo crammed; labels overlap ("Integrations", "Company second brain", "Architecture" run into each other); bar is 440px wide in a 390 viewport, "Settings" cut, "Your settings" unreachable.
- Home: guided-demo text wraps into an 11-line column beside its button; KPI 2x2 + Total alone.
- Incidents: alert line overflows (od-row-alert 355 > 324), text cut at the edge.
- INTEGRATIONS 390 (broken): the Slack detail panel overlays the catalog; the intro paragraph is squeezed to a ~20px column behind it, one fragment per line ("Con / the / sys / you...").
- Second brain: title block = half the first screen; view tabs clipped ("Improvement"); map clipped (sb-map-scroll 700 > 290).
- War room: header = 4 rows (~185px); chat first, canvas below; 8.2 screens; sub-tabs not visible in the first screen; wall clipped 717 > 390.

## Declare incident dialog 1440
- Good: 3 fields, one primary. Subtitle "Opens a room for it. You are recorded as the person who declared it, and anyone you share the room with sees the name first." can go.
- Severity order here is SEV1→SEV4; Home lists sev3, sev2, sev4.

## Not reviewed live (signed-in session only): sign-in, register, reset password, invite accept, verify email, share redeem, CLI auth, SSO complete, connect assistant consent, Demo sheet (flag off in prod), Resources page, Business tab (flag off), On-call admin layers (no schedules exist), Members tour gate.
