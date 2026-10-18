# Review: Company second brain, Architecture, Resources, Your settings, Settings

Evidence: production screenshots and metrics (notes.md) plus source under `libs/org-ui/src`; Resources and Business from source only. No emails copied. Shortened field names: **Wrong** = What is wrong, **Target** = Target design, **Remove** = Text to remove, **Tooltip** = Text to move into an info tooltip, **Must stay** = Text that must stay visible. A field is left out when it is empty.

## Do these first

1. **Mid-word breaks:** `apps/web/src/styles.css:104-108`, `.muted.small { word-break: break-all }`. Use `overflow-wrap: break-word`. S.
2. **Radio misalignment:** `styles.css:122` sets `input { width: 100% }`; line 136 un-sets only checkboxes. Add `input[type='radio']`. Fixes Governance and Maintenance. S.
3. **InfoTip does not exist** (245 native `title=`, dead on touch). Build one in `libs/warroom-ui/src/ds`: an `i` button, click or focus opens a one-line toggletip, Esc closes. "Tooltip" below means this. Reuse `ds/Menu.tsx` and `ds/SidePanel.tsx`.
4. Settings cards each render an `<h1>`; use `h2`, keep one `h1` in the shell.
5. **No confirm on destructive actions:** Maintenance Delete (`MaintenanceWindowsConfig.tsx:241`), assistant Revoke (`ConnectedAssistants.tsx:112`), API key Revoke (`ApiKeys.tsx:113`). Reuse "Confirm delete" (`ArchitectureMapPage.tsx:225`).

---

## COMPANY SECOND BRAIN

### Company second brain: frame (all views)
- **Where**: `tab=grandbo&view=`; `grandbo/GrandboPage.tsx:274-333`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **Wrong**:
  - Triple title: shell header, eyebrow "Institutional memory" (:281), H1 (:283), 2-line description (:284), about 150px; half the first screen at 390 (brain-390).
  - 11 controls on Map, 12 on List, which wraps (brain-list-1440): 5 tabs, search, 3 chips, Download, Connect, Show retired.
  - "Add context" sits orphaned under the content (:413-430).
- **Target**: Remove the card, eyebrow, H1 and description (InfoTip on the shell title). One row: tabs (Map, List, Wiki, Improvements), Search, Filter popover (maturities, Show retired), "Use elsewhere" menu, primary "Add context".
```
Company second brain (i)                  [+ Declare incident]
[Map|List|Wiki|Improvements] [Search] [Filter] [Use elsewhere v] [Add context]
```
- **Actions**: primary Add context (admins); secondary Filter, Use elsewhere (menu: Download for Obsidian, Connect). Removed: 3 chips.
- **Remove**: eyebrow (:281); in-page H1 (:283).
- **Tooltip**: description (:285) → "What the organization learned from resolved incidents."
- **Must stay**: download errors; "Nothing learned yet. This fills in by itself as incidents are resolved."
- **Responsive**: 1024 search becomes an icon; 390 tabs scroll, other controls in one menu, List first (map is `min-width: 700px`, `second-brain.css:103`).
- **Done when**: header plus toolbar at most 96px at 1440; at most 3 buttons and 1 field per view.

### Map
- **Where**: `view=map`; `GrandboPage.tsx:134-158`, `mindmap.ts:250`.
- **Verdict**: Polish. **Priority**: P1. **Effort**: M.
- **Wrong**: "How to read this" (:137) is a permanent 340px column of 3 paragraphs beside about 8 nodes (brain-map-1440); labels cut at 18 characters ("WALKTHROUGH T048..."); clipped at 390 (700 > 290).
- **Target**: Full-width map, a "Legend" popover, detail panel only on selection, 28-character labels.
- **Remove**: the "How to read this" panel (:137-146); hint (`SecondBrainMap.tsx:168`).
- **Tooltip**: (:143) "A dotted outline marks a seedling..." → "Dotted: one incident. Heavy: established. Red: contradicted."
- **Must stay**: "Nothing matches your search or filters."
- **Responsive**: 390 opens List.
- **Done when**: no instruction paragraph; panel closed by default.

### List
- **Where**: `view=list`; `GrandboPage.tsx:93-131`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: raw ids as group labels ("FROM AN INCIDENT: INCIDENT 01A06C1F", brain-list-1440); each summary repeats its title; five facts per row (:102-125).
- **Target**: One-line rows (title, maturity word, count); "Open wiki page" inside the expanded row; groups named "Landfall 166".
- **Remove**: the repeated first sentence; "Show retired" at 0.
- **Must stay**: maturity word, "contested".
- **Done when**: no raw id in a group label.

### Wiki
- **Where**: `view=wiki`; `wiki/WikiView.tsx:190-250`, `wiki.css:70`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: M.
- **Wrong**: columns `204px 1fr 272px`, tree titles wrap 4 lines (brain-wiki-1440); two searches ("Find a page", "Filter pages").
- **Target**: One-line tree titles; right rail folds into a "Links" toggle; Cmd K is the only search.
- **Remove**: "Filter pages" box.
- **Tooltip**: (:205) "The wiki is written by the learning pass. This copy is from..." → "Written by the learning pass. Copy from Oct 18."
- **Must stay**: missing-page notices (`WikiPageView.tsx:160`).
- **Done when**: tree titles fit one line.

### Improvements
- **Where**: `view=improvements`; `grandbo/ImprovementsList.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **Wrong**: each card repeats kind chip, title, "DONE WHEN" paragraph, "From ... lesson", "OWNER nobody yet", "TRACKER no link yet", Edit, Mark done, Dismiss (:99-224): 24 controls on 6 cards, 302 words; same data as Home.
- **Target**: Table by priority: done check, title with kind chip, one-line "Done when", owner; row opens a side panel (owner, tracker link, priority).
- **Actions**: visible done check; menu Edit, Dismiss.
- **Remove**: "nobody yet", "no link yet"; lead sentence (:21).
- **Tooltip**: `KIND_MEANING` (:24) → InfoTip on the chip, "Prevent: stop it happening again."
- **Must stay**: "Landfall tracks these and never applies a change."; "A link has to start with http:// or https://."
- **Done when**: at most 2 inline controls per row.

### Download for Obsidian and Connect
- **Where**: `grandbo/VaultActions.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: "What to do next" (:78-100) pushes the page down; the Connect dialog stacks 5 sections (:191-287).
- **Target**: A toast "Saved <file>" with a Steps popover; dialog with address and Copy on top, tabs "Claude app", "Claude Code", "Other".
- **Remove**: "What a connected client can do" list (:209-217).
- **Tooltip**: capabilities → "Read-only: index, search, pages, recent changes."
- **Must stay**: "The connection reads the Company second brain and cannot change it."; switched-off notice (:203).
- **Done when**: dialog fits 1366x768 without scrolling.

---

## ARCHITECTURE

### Architecture (merge: Company second brain Architecture view into the Architecture page)
- **Where**: `tab=architecture`, `tab=grandbo&view=architecture`; `architecture-map/ArchitectureMapPage.tsx`, `grandbo/ArchitecturePicture.tsx`.
- **Verdict**: **Merge** into one page: Graph, List, Sources, Business. **Priority**: P1. **Effort**: L.
- **Wrong**:
  - Two surfaces, one subject (brain-architecture-1440, architecture-1440); the tab "Map" (:710) is a list.
  - 10 rows each with type chip, "unconfirmed", "observed 15d ago", mono "from: a document since removed, ..." (:87), Edit, Delete: 20 text buttons, 33 in all.
  - Triple title: eyebrow (:698), H1, description (:702); under the graph 2 legend sentences (`ArchitecturePicture.tsx:60-61`) and a 3-line instruction box.
- **Target**: One sidebar item "Architecture" (`OrgDashboardPage.tsx:103`). Graph by default (solid known, dashed assumed). Selecting a node opens one side panel: why, sources, and for admins Edit and Delete. List is a table (Name, Type, Status, Last seen).
```
Architecture (i)                           [+ Declare incident]
[Graph|List|Sources|Business] [Find] [Types v] [Legend] [Add v]
| graph (dashed = assumed)            | checkout-api  Service   |
|                                     | Why: 2 incidents  [Edit]|
```
- **Actions**: primary Add (element, relationship, upload); secondary Types, Legend; Edit and Delete move to the panel.
- **Remove**: eyebrow (:698); description (:702-704); "Select a resource or a dependency to see why..." (`ArchitecturePicture.tsx:359`); mono "from:" strings.
- **Tooltip**: (:702) "Every service, dependency, and data store your organization has documented." → "Services and dependencies from documents, accounts and incidents."; (:60) "An arrow points from a resource to what it depends on." → "Arrow: depends on."
- **Must stay**: dashed versus solid encoding; open-conflict banner with Keep existing and Accept incoming (:593); "Confirm delete".
- **Responsive**: 1024 panel overlays; 390 defaults to List.
- **Done when**: `view=architecture` links (`LearningReviewSection.tsx:154`, `WikiPageView.tsx:219`, `GrandboPage.tsx:336`) redirect; Company second brain views are Map, List, Wiki, Improvements.

### Architecture: Sources
- **Where**: `ArchitectureMapPage.tsx:474-678`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: plain grey empty state (architecture-sources-1440); rows carry 3 badges plus mono meta.
- **Target**: Table (Name, Domain, Status, Uploaded); one primary "Upload document"; menu Download original, Delete (confirm).
- **Remove**: (:667) "Nothing uploaded yet, so the map has no documents to cite." → "No documents yet."
- **Tooltip**: (`UploadArchitectureDocModal.tsx:105`) "A topology diagram, a README, an infra doc..." → "Text, Markdown, PDF or image."
- **Must stay**: "redacted for secrets before anything is stored"; the supersede warning (:143).
- **Done when**: empty state is title, sentence, button.

### Architecture: Business (flag-gated, from source)
- **Where**: `architecture-map/BusinessProcessesBody.tsx`.
- **Verdict**: Restructure. **Priority**: P2. **Effort**: L.
- **Wrong**: 2 header buttons and 3 paragraphs (:545-557); an admin row holds 8 plus 2 per link controls (:376-456); "inferred (working theory)" on every row (:95).
- **Target**: Table (Process, Tier, Owner, Systems, Status); row opens a side panel (edit, links, SLOs, updates); bulk "Confirm selected"; primary Add a process.
- **Remove**: (:554-557).
- **Tooltip**: (:546) "What your organization does, linked to the systems each part relies on..." → "Business areas shown in the room when a system fails."
- **Must stay**: a one-word "inferred" label (confidence rule).
- **Done when**: at most 2 inline controls per row.

### Resources (from source)
- **Where**: `tab=resources&resource=<kind>:<id>`; `resources/ResourcePage.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**:
  - Dead link: "Search the second brain for {id} →" (:137) appends `&q=` (:70) but `GrandboPage.tsx:168-169` reads only `view` and `thought`.
  - Shell title stays "Resources"; the empty state repeats it as H2 with 2 lines (:60-63).
  - 10px labels (`resources.css` `.rp-h3`); full `toLocaleString()` dates (:29).
- **Target**: Header is the entity chip and name; sections Architecture, Incidents (relative time), Read by widgets; one merged empty line; link "Open in Company second brain" that applies `q`.
- **Remove**: the two empty sentences (:97,:110) when both are empty.
- **Must stay**: load error.
- **Done when**: the link applies the search; labels at least 11px.

---

## YOUR SETTINGS

### Your settings: Profile
- **Where**: `?me=1&tab=profile`; `settings/ProfileSettings.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: card title "Your profile" repeats the tab; Display name looks disabled while the read-only Email looks active (:56, yoursettings-profile-1440); the "Dark" button shows the action, not the state, inside the Save form (:74-80).
- **Target**: Labelled Display name; Email as a plain locked row; Appearance as Light, Dark, System, applied instantly; Save only when dirty.
- **Remove**: "Your profile".
- **Tooltip**: (:51) "This is how your name appears to everyone in the war room." → "Shown to everyone in the war room."
- **Must stay**: save errors, "Saved."
- **Done when**: editable looks editable.

### Your settings: Contact
- **Where**: `tab=contact`; `settings/ContactSettings.tsx`, `contact/ContactForm.tsx`, `contact/model.ts`.
- **Verdict**: Polish. **Priority**: P1. **Effort**: S.
- **Wrong**: purpose stated 3 times ("Contact details", "Used when you are on call...", `model.ts:6`); 6 Up/Down buttons, 3 always disabled (`ContactForm.tsx:80,83`); 4 hint blocks, 79 words.
- **Target**: Mobile number, Time zone, "Reach me by" list with drag handles (keyboard: arrows), Second email, one Save.
- **Remove**: subtitle and the repeated question.
- **Tooltip**: (`model.ts:7`) "Only you and your organization's admins can see your phone number." → "Only you and admins see your number."; (:8) → "Pages sent here are recorded with this address."
- **Must stay**: "Start with + and your country code."; "Phone is saved but not used yet. Pages go to the next method." (from :10); field errors.
- **Done when**: no Up/Down buttons.

### Your settings: Connected assistants
- **Where**: `tab=assistants`; `settings/ConnectedAssistants.tsx`.
- **Verdict**: Restructure. **Priority**: P2. **Effort**: S.
- **Wrong**: 7 rows, 5 identical "An app calling itself Claude" (:103) with red text Revoke (yoursettings-assistants-1440); no confirm (:112).
- **Target**: URL with an outlined Copy button; table grouped by app ("Claude (5)"): App, Access, Last used, menu with Revoke (confirm).
- **Remove**: the "An app calling itself" prefix.
- **Tooltip**: (:70) "Add this URL to Claude to get a read-only view of your incidents." → "Add this URL in Claude, then sign in and approve."
- **Must stay**: header "Name (self-declared)"; "Stops working immediately" on revoke.
- **Done when**: Revoke asks first.

### Your settings: API keys
- **Where**: `tab=api-keys`; `settings/ApiKeys.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: placeholder as label (:77); revoked key listed like an active one; no revoke confirm (:113).
- **Target**: Label "Key name" and primary "New key"; table Name, Last four, Last used, menu; revoked under "Show revoked".
- **Tooltip**: (:70) "A personal, long-lived credential for scripts, CI jobs..." → "Personal long-lived key for scripts and CI."
- **Must stay**: the modal "Copy this now ... it will not be shown again".
- **Done when**: revoked keys hidden by default.

---

## ORGANIZATION SETTINGS

### Settings: section navigation (shell)
- **Where**: `tab=settings&section=`; `pages/OrgDashboardPage.tsx:133-170,656`.
- **Verdict**: Restructure to a grouped left nav. **Priority**: P0 at 1024. **Effort**: M.
- **Wrong**:
  - 9 tabs overflow at 1024 (837 > 780), "Audit log" cut off, no scroll cue (settings-governance-1024).
  - Pages disagree: Workflows has its own H1 (`WorkflowSettings.tsx:175`), Audit runs full width, Beacon has a mascot, General holds one card.
  - Instant toggles mix with a bottom Save.
- **Target**: Groups: **People and access** (Members, Sign-in and SSO incl. Guest access), **Incidents** (Workflows, Maintenance windows, Governance), **Agents** (Agent instructions), **Records** (Audit log). General is dissolved; old `general`, `beacon`, `instructions` URLs alias. Left nav at 960px content width or more, else a menu button. Toggles save instantly with "Saved"; text forms get a sticky Save and Discard bar.
```
Settings
| PEOPLE: Members, Sign-in   | Members (14)   [Search] [Invite] |
| INCIDENTS: Workflows,      | Name  Role  Status           ... |
|   Maintenance, Governance  |                                  |
| AGENTS: Instructions       |                                  |
| RECORDS: Audit log         |                                  |
```
- **Responsive**: 1440 nav 176px; 1024 and 390 menu button "Members v".
- **Done when**: no horizontal scroll at 1024 and 390; one save pattern per page.

### Settings: General
- **Where**: `section=general`; `admin/GuestJoinConfig.tsx`.
- **Verdict**: Merge into Sign-in and SSO as "Guest access". **Priority**: P2. **Effort**: S.
- **Wrong**: paragraph (:59-61) and toggle status (:74-76) say the same thing (settings-general-1440); a tab for one switch.
- **Target**: A "Guest access" row: toggle and live status.
- **Remove**: "When on, people without a Landfall account can join a war room as named guests via a share link..." (:59-61).
- **Tooltip**: → "Guests join named, without an account, by share link."
- **Must stay**: the status line.
- **Done when**: no General tab.

### Settings: Members
- **Where**: `section=members`; `members/Invitations.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **Wrong**:
  - Leads with the invite form: Email, Role, full-width "Send invitation" (:83-110, settings-members-1440).
  - No people table: accepted invitations double as members in tall cards (:117); (:84) restates the title.
  - `GET /o/:slug/members` exists (name, role); no role-change route (`members.controller.ts` has only GET).
- **Target**: People table first, pending invitations as "Invited" rows, "Invite people" opens a dialog.
```
Members (14)                      [Search] [Invite people]
Name     Email     Role        Status    On-call contact
```
- **Actions**: primary Invite people; row menu Revoke (confirm).
- **Remove**: (:84); "Pending & recent" (:117); "No invitations yet." (:123, becomes an empty state).
- **Tooltip**: Role → "Admin manages settings. Responder joins incidents. Viewer reads."
- **Must stay**: send errors; the tour gate "Take the tour first, so you know what you are inviting people to."
- **Responsive**: 390 stacked rows.
- **Done when**: people listed before any form; screenshots blur emails.

### Settings: Security and SSO
- **Where**: `section=security`; `settings/SecurityPanel.tsx`, `IdentityProviderSettings.tsx`, `admin/SsoConfig.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **Wrong**: 5 cards each open with a 2 to 3 line paragraph, 213 words (`IdentityProviderSettings.tsx:101`, `DomainClaims.tsx:76`, `ScimSettings.tsx:176`); labels sit tight under the field above (`styles.css:116`); a configured provider shows 7 buttons (`IdentityProviderSettings.tsx:177-285`).
- **Target**: Status header with three steps (Connect, Test, Activate), only the next one primary; Email domains and SCIM as collapsed rows; Legacy under "Advanced"; Re-validate, Rotate, Disable, Remove in one menu.
- **Remove**: the intros above; `SecurityPanel.tsx:67`; unclear "Leave nothing else assumed" (`SsoConfig.tsx:160`).
- **Tooltip**: (`DomainClaims.tsx:76`) "Proving you own a domain lets people at that domain be routed..." → "Verified domains route sign-ins and link accounts."
- **Must stay**: redirect URI as copyable code (:129); "Stored in the secret manager. Never shown again."; break-glass "The organization owner always keeps a password sign-in, even when SSO is required." (`SecurityPanel.tsx:76`); SCIM token modal; DNS TXT steps.
- **Done when**: one primary per card; legacy collapsed.

### Settings: Maintenance windows
- **Where**: `section=maintenance-windows`; `admin/MaintenanceWindowsConfig.tsx`.
- **Verdict**: Restructure (list plus drawer). **Priority**: P1. **Effort**: M.
- **Wrong**:
  - Always-open "New window" form (:254) under an empty list: 14 inputs, 7 day checkboxes (settings-maintenance-1440).
  - Radios put the label under the dot; mid-word break "ev erything" (:283).
  - Placeholders look filled; free-text "Start time (UTC, HH:MM)" (:317); Delete unconfirmed (:241).
- **Target**: List rows (name, "Every day 02:00 to 03:00 UTC", scope, Active, switch); primary "New window" opens a side panel with day chips and time pickers; history behind a link; menu Edit, Delete (confirm).
- **Remove**: (:365) "What was silenced, by which window, and when..."
- **Tooltip**: (:211) "Silence automated alerts for a defined time and scope" → "Silences automated alerts. Humans declaring an incident are never silenced."
- **Must stay**: "At least one of the two fields above is required" (as "Needs a source or a service"); errors; "UTC".
- **Done when**: no form on first view; Delete asks first.

### Settings: Governance (admission gate stays)
- **Where**: `section=governance`; `admin/AdmissionPolicyConfig.tsx`, `AdminAdmitConfig.tsx`, `RetractionDeliveryConfig.tsx`, `ChatQuestionGraceConfig.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **Wrong**:
  - 336 words in 13 blocks, 17 inputs, four cards with four `<h1>` (:81); radios float mid-row (settings-governance-1440).
  - Jargon: "Claims" (:83), "Corroborators", "Human in the chain", "Member corroborator" (:127), "product floor".
  - "locked" appears 7 times beside disabled checkboxes (:162-173); "Human in the chain" is always locked.
  - "Questions nobody answers" is chat behaviour, not governance.
- **Target**: Level 1: one sentence "Findings wait for a person's check before agents share them", then three radios, labels only. Level 2: an InfoTip per option and a collapsed "Advanced: bars per finding type" (Type, People who must agree, Member must agree; floors as "2 (minimum)"). Chat-reply timing moves to Agent instructions.
```
Governance
Findings wait for a person's check before agents share them. (i)
Admission gate  (o) Enforcing  ( ) Report-only  ( ) Off
Admins may admit directly [on] (i)   Retraction [Urgency routing v] (i)
> Advanced: bars per finding type
```
- **Remove**: paragraphs (:82-86, :117-120); the "Human in the chain" column.
- **Tooltip**: (:28) "Findings and proposals wait in the main-context widget..." → "Findings wait until enough people agree."; (:29) "Nothing is held; the widget shows..." → "Nothing is held. You see what would have been."; (:30) → "Everything enters at once, marked gate off."
- **Must stay**: "A person is always required. No setting changes that." (replaces :181); when not Enforcing, "Findings are not being held."; the product-level disabled note (:89); errors.
- **Responsive**: 390 radios stacked.
- **Done when**: radios aligned; no "claim", "corroborator" or "locked" text; one `<h1>`.

### Settings: Workflows
- **Where**: `section=workflows`; `workflows/WorkflowSettings.tsx`.
- **Verdict**: Polish. **Priority**: P1. **Effort**: M.
- **Wrong**: own H1 and description (:175-179); four cards repeat "Automatically queried when an incident reaches this stage." (:103) and the Action steps note (:137), 162 words, 2.3 screens (settings-workflows-1440); step row has 5 controls; Save sits below all four cards.
- **Target**: Four collapsed stage sections with step counts; empty stage "No steps" plus "Add step"; scope input under "Advanced"; sticky Save.
- **Remove**: (:177), (:103), (:153) "Org memory updates automatically when this incident closes".
- **Tooltip**: (:137) "Suggests an action (e.g. opening a ticket) for a human to apply outside Landfall" → "Actions are suggestions. A person applies them."
- **Must stay**: once, "No ticketing integration is connected yet"; save error.
- **Done when**: Save reachable without scrolling; no sentence repeated.

### Settings: Agent instructions (Beacon and Investigation merged)
- **Where**: `section=beacon` and `section=instructions`; `admin/BeaconSettings.tsx`, `settings/InstructionsSettings.tsx`.
- **Verdict**: **Merge**. **Priority**: P1. **Effort**: M.
- **Wrong**:
  - Both tabs write one document (`putInstructions` in each); Beacon even says the rest is "under Settings → Investigation" (:161).
  - Beacon: eyebrow, H1, 7-line paragraph (:120), mascot, then the 929-word default prompt (:139) before the editor (3.0 screens).
- **Target**: One page, editor first (textarea, inline counter, primary Save, Revert to default), then "Component guidance" (select, Add), then collapsed "View default instructions", "Security rules", "Version history". Reply timing for unanswered questions lands here.
- **Remove**: mascot; (:138) "What Beacon does for every organization..."; (:161); `InstructionsSettings.tsx:211`.
- **Tooltip**: (:120) "Beacon is Landfall's investigating agent. You can add your own investigation guidance below" → "Added to Beacon's default instructions."; (`InstructionsSettings.tsx:233`) → "Sent only while that component is pinned."
- **Must stay**: "Tone and guidance only. This cannot grant access or skip human approval."; the conflict message "Someone else saved a newer version" with Reload.
- **Done when**: editor visible without scrolling; one tab; default prompt collapsed.

### Settings: Audit log
- **Where**: `section=audit`; `settings/AuditLogPanel.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M (server label).
- **Wrong**:
  - Rows are raw HTTP: "POST" plus ".../edge/presence/heartbeat" (:151); heartbeats and widget-data writes fill the first 20 rows (settings-audit-1440), 967 words.
  - 8 filter controls (:98-127), free-text "Actor id" and "Incident id", "Apply", two export buttons; full width (:83) unlike its siblings.
- **Target**: Default to security and admin activity with a sentence column; routine traffic behind "Show routine activity (214)"; filters Date range, Who, Denied only; one Export menu; auto-apply.
```
Audit log       [Last 7 days v] [Who v] [Denied only] [Export v]
When     Who      What                                  Result
2:16 PM  jhonny   Changed severity to SEV2 (Landfall 188)  Allowed
(214 routine entries hidden)  [Show]
```
- **Remove**: raw verb and path columns; Apply.
- **Tooltip**: (:86) "Every security-relevant action in this organization, newest first." → "Security actions, newest first. Exports are logged."
- **Must stay**: export cap note (10,000 entries); "Denied" in danger tone; "No entries match this filter."
- **Responsive**: 390 cards.
- **Done when**: no UUID or HTTP verb in the default view; heartbeats hidden.

### Settings: non-admin "managed by admins"
- **Where**: `settings/SettingsManagedByAdmins.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **Wrong**: 3 paragraphs; the list of settings areas (:18) is not actionable.
- **Target**: One sentence with admin names and a Your settings link.
- **Remove**: (:18-20).
- **Must stay**: admin names; the link.
- **Done when**: at most 2 lines.

---

## Summary table

| Page | Verdict | Pri | Effort | Change |
|---|---|---|---|---|
| Global CSS | Fix | P0 | S | Text breaks, radios |
| Second brain frame | Restructure | P1 | M | Lean 8-control toolbar |
| Map | Polish | P1 | M | Legend popover, full width |
| List | Polish | P2 | S | Human group names |
| Wiki | Polish | P2 | M | One search, folding rail |
| Improvements | Restructure | P1 | M | Table, side panel |
| Download, Connect | Polish | P2 | S | Menu, toast, tabbed dialog |
| Architecture | Merge | P1 | L | One page, one side panel |
| Sources | Polish | P2 | S | Table, short empty state |
| Business | Restructure | P2 | L | Table, drawer, bulk confirm |
| Resources | Polish | P2 | S | Fix dead `q` link |
| Profile | Polish | P2 | S | Instant theme |
| Contact | Polish | P1 | S | Drag to order |
| Connected assistants | Restructure | P2 | S | Grouped table, confirm |
| API keys | Polish | P2 | S | Label, hide revoked |
| Settings nav | Restructure | P0 | M | Grouped left nav |
| General | Merge | P2 | S | Into Sign-in |
| Members | Restructure | P1 | M | People table first |
| Security and SSO | Restructure | P1 | M | Status plus next step |
| Maintenance windows | Restructure | P1 | M | List plus drawer |
| Governance | Restructure | P1 | M | One sentence, InfoTips |
| Workflows | Polish | P1 | M | Collapsed stages, sticky Save |
| Agent instructions | Merge | P1 | M | One editor-first page |
| Audit log | Restructure | P1 | M | Readable, hide routine |
| Non-admin settings | Polish | P2 | S | One sentence |
