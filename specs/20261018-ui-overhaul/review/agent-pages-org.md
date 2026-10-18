# Review: Home, Incidents, On-call, Integrations, Declare dialog, auth pages

Strings are quoted without the em dashes some contain. `OD` = `libs/org-ui/src/pages/OrgDashboardPage.tsx`, `W` = `apps/web/src`, `F` = `libs/org-ui/src/features`.

**Build once.** (1) `InfoTip`: 16px (i) real button, opens on hover, focus and click, Esc closes, `aria-describedby`, under 15 words. None exists (about 245 native `title=`). (2) Detail drawer: reuse `SidePanel`, threshold 1280. (3) Fix `.muted.small { word-break: break-all }` (`W/styles.css:104-108`): use `overflow-wrap: break-word`. (4) Row overflow: reuse `ds/Menu.tsx`.

### Home (Overview)
- **Where**: `/?org=1&slug=<org>`; `OD`, `F/org/OverviewPanels.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **What is wrong**:
  - 1.6 screens, 312 words, 137 of them helper text (notes.md).
  - The guided-demo card (`OD:448-474`) leads a returning user's page; at 390 it is an 11-line column (home-390.png).
  - "Open", the one actionable KPI, is grey: `warn` maps to `--am: #6e6e6e` (`tokens.css:57`).
  - By severity and By status (`OD:593-596`) spend a row on 6 numbers; the fourth panel orphans at 1440 (home-1440.png; grid `org.css:297`).
  - Header "Overview" (`OD:96`), rail "Home".
- **Target design**: Three KPIs (Open loud, MTTR, MTTA), three panels in one row. The guided demo does not stay for a returning user: first-run or in-progress only, as a 40px strip; replay moves to the Demo sheet.
```
Home                      [+ Declare incident]
[ OPEN 4 ] [ MTTR ] [ MTTA ]  (i)
+---------------+ +-----------+ +-----------+
| Incidents View| | Improve.  | | 2nd brain |
| SEV2 Otel  3h | | Prevent.. | | lesson    |
+---------------+ +-----------+ +-----------+
```
- **Actions**: visible: "+ Declare incident" (primary), per-panel "View" links. Overflow: replay demo. Removed: demo card, Resolved and Total tiles, both breakdowns.
- **Text to remove**: "You've already been through the guided demo ..." (`OD:456`); "No settled incidents yet. They appear here once resolved." (`OverviewPanels.tsx:83`; keep "None yet."); lesson summaries (:147).
- **Text to move into an info tooltip**: "4 demo/self-monitoring incidents are excluded from these totals." (`ExclusionNote.tsx:45`) => "Excludes demo and self-monitoring incidents."; "No open improvements. One appears when ..." (:102) => "Added when a review recommends one."; "Nothing yet. The second brain learns on its own ..." (:127) => "Written after each resolved incident."
- **Text that must stay visible**: load errors, "Nothing open."
- **Responsive**: 1440 three columns; 1024 KPIs one row, panels 2 then 1; 390 compact KPI tiles, stacked panels.
- **Done when**: KPIs and panels fit 1366x768; no paragraph over 20 words.

### Incidents list
- **Where**: `...&tab=incidents`; `OD:232-300`, `OD:605-636`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: L.
- **What is wrong**:
  - 3.4 screens, 38 links, 686 words; a tall card per incident (incidents-1440.png).
  - No filter, search, sort or open/closed split; open and archived interleave; paging is a "Load more" button (`OD:626`).
  - Row 2 repeats the title: source chip, "SERVICE"/"UNKNOWN", mono service, description equal to title (`OD:282-297`).
  - Open is grey, resolved green (`OD:268-277`); date only (`OD:280`); `Incident` has no commander or responders (`libs/warroom-ui/src/api/incidents.ts:10`).
  - 390: alert line overflows 355 > 324 (incidents-390.png).
- **Target design**: A dense table: severity, title (service beneath only if different), status, age, commander avatar, responder count. Filters: Open / Closed / All (archived only under All), severity menu, search over title and service. Add commander and responders to the list's server fold (`OD:217-227`), never a request per row.
```
Incidents          [Demo] [+ Declare incident]
[Open 4|Closed 30|All] [Severity v] [Search..]
SEV   Title              Status   Age Cmdr Team
SEV2  OtelCollectorInt.  * open   3h  JH   +2
```
- **Actions**: visible: "+ Declare incident" (primary), "Demo" (secondary, flag-gated). Row is the link. Removed: "Load more" button (text link).
- **Text to remove**: "SERVICE" and "UNKNOWN" labels; context line equal to the title (`OD:295`).
- **Text to move into an info tooltip**: source chip (`OD:285`) => icon, "Source: Alertmanager"; date `10/18/2026` => hover on age.
- **Text that must stay visible**: category. FR-009 and FR-010 (`specs/639-incident-classification/spec.md:190-196`) require it in lists, including "Unclassified": plain muted text in a column at 1280 and up, not a chip per row. Banners, shortened: "Self-monitoring coverage unverified since 10:02. Some alerts may not be recorded." (`OD:333`); "Maintenance window active: X. Matching alerts are silenced, not dropped." (`OD:370`).
- **Responsive**: 1440 table; 1024 drop Category and Team; 390 two-line cards.
- **Done when**: 1366x768 shows 12 or more rows; filters survive reload.

### Demo sheet (flag `PRACTICE_ENABLED`, source only)
- **Where**: Incidents "Demo" button; `W/features/practice/PracticeCatalogDialog.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: M.
- **What is wrong**:
  - Before the first scenario: a 4-sentence "What will happen" (`:196`, `libs/simulation/src/practice/catalog.ts:181`) and three chip-filter rows (`:350-380`).
  - 14 cards, 2 startable (`practice-runs.service.spec.ts:383`); 12 "Coming soon" cards fill the grid.
  - Detail repeats facts in a 5-row list plus a note (`:521`).
- **Target design**: One visible line, "Simulated. Nothing real is touched and nobody is paged." Level as a segmented control, Kind and Source in one Filters menu, startable cards first, "Show 12 more" for the rest.
```
Demo                              [Close]
Simulated. Nothing real is touched.
[Easy|Medium|Hard] [Filters v]
[Title Easy 20 min] [Title Medium 30 min]
```
- **Actions**: visible: "Start this scenario" (primary), "Back" (secondary). Removed: "Clear filters" (menu Reset).
- **Text to remove**: "What will happen" section; per-level blurbs (`catalog.ts` LEVELS).
- **Text to move into an info tooltip**: "Send the room link to colleagues in your organization ..." (`:650`) => "Share the room link with your team."; "One demo runs per organization at a time ..." (`:521`) => "One demo at a time per organization."
- **Text that must stay visible**: "Nothing real is touched and nobody is paged"; "Paste once. Reaches this demo's sandbox only." (`:665`); failures.
- **Responsive**: 1440 three columns; 1024 two; 390 full-screen sheet, sticky Start.
- **Done when**: a scenario card shows without scrolling at 1366x768.

### On-call
- **Where**: `...&tab=oncall`; `F/oncall/OnCallTab.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: L.
- **What is wrong**:
  - Empty: 1.8 screens, 11 buttons, 11 inputs, 157 helper words. With a schedule it stacks 8 sections (`OnCallTab.tsx:213-410`).
  - "Build schedules and escalation policies here. On-call comes from PagerDuty." (`:216`) contradicts itself; the setting that decides it is the last section (`SourcePanel.tsx:35`).
  - Forms clamp to 720px (`oncall.css:11`), right half empty (oncall-1440.png).
  - "Test rules" is 7 always-open inputs (`RoutingRulesPanel.tsx:307`); each rule row has Up, Down, On, Edit, Delete.
- **Target design**: Yes, sub-tabs Schedules, Escalation, Routing, and the test form in a drawer. A source chip at the right of the tab bar ("Source: PagerDuty v") replaces the lead line and opens the existing Source form. Approvals become a status row atop their tab. Calendar full width.
```
On-call                 Source: PagerDuty v
[Schedules] [Escalation] [Routing]
+-----------+ +-----------------------------+
| Platform  | | Calendar, full width        |
| now: Dana | | Overrides | Layers          |
+-----------+ +-----------------------------+
```
- **Actions**: visible: "+ Schedule" / "+ Policy" / "+ Rule" (primary per tab), "Test rules", "Approve". Overflow (row): Move up, Move down, Delete (last). Removed: always-open create form; "Add a catch-all" (menu item).
- **Text to remove**: "Build schedules and escalation policies here." (`:216`); "Click a shift for who and when." (`ScheduleTimeline.tsx:293`); "Describe a sample alert ..." (`RoutingRulesPanel.tsx:308`).
- **Text to move into an info tooltip**: "A policy says who is paged first ..." (`PoliciesPanel.tsx:245`) => "Who is paged, in order, with waits."; "Rules decide which policy an alert pages ..." (`:473`) => "First matching rule wins. Catch-all takes the rest."; "An override puts one person on call ..." (`ShiftsAndOverrides.tsx:108`) => "One person on call for a set time."; `LAYERS_INTRO` (`LayersEditor.tsx:24`) => "Higher layer wins. Gaps fall through."; "Landfall pages by Slack or email and never writes anything to PagerDuty ..." (`:195`) => "Landfall never writes to PagerDuty."
- **Text that must stay visible**: "Nothing is paged." in the test drawer; "Automatic escalation has not been approved, so it is off." (`model.ts:160`) as "Auto-escalation off: not approved."; save consequences, one line each: "Saving can change who is on call right now." (`model.ts:30`), "Saving a rule pauses auto-paging until re-approved." (`:266`), "Changing the time zone moves every shift boundary." (`OnCallTab.tsx:286`); `AUTOPAGE_COPY` (`routingModel.ts:50`) becomes the Approve confirmation.
- **Responsive**: 1440 list and editor side by side; 1024 one column, 480px drawers; 390 scrolling tabs, calendar as list, full-screen drawers.
- **Done when**: source visible on first screen; test form absent from the DOM until opened.

### Integrations (catalog)
- **Where**: `...&tab=integrations`; `F/integrations/IntegrationsTabs.tsx`, `IntegrationsPanel.tsx`.
- **Verdict**: Restructure. **Priority**: P0. **Effort**: L.
- **What is wrong**:
  - 30 buttons at 1440; 4.1 screens at 1024, catalog squeezed to one column beside the form (integrations-1024.png).
  - 390 is broken: detail overlays the catalog, intro wraps to a 20px column (integrations-390.png). `.integ-detail` is `flex: 0 0 400px` (`integrations.css:171`); one 900px rule (`:270`).
  - A form is always open: `?? providers[0]` (`IntegrationsPanel.tsx:67`) selects Slack, not the first card.
  - Three tabs split one idea; two counters ("10 configured", "15 installed").
- **Target design**: One catalog: search, Status filter (All, Connected, Not connected), Type menu, count at left. Compact cards (logo, name, status dot). Nothing selected on load; a click opens the detail, docked 420px at 1280 and up, drawer below, full-screen sheet under 720.
```
Integrations              [+ Declare incident]
[Search] [All|Connected|Not] [Type v] 10 connected (i)
+---------+ +---------+ +---------+ +---------+
| Datadog | | Coralog.| | Sentry  | | Azure   |
| * ok    | | * ok    | | o off   | | o off   |
+---------+ +---------+ +---------+ +---------+
```
- **Actions**: visible: none on the page (cards are the controls). Removed: three tabs, second counter.
- **Text to remove**: per-card "Configured" words (the dot carries it); letter placeholders become real marks.
- **Text to move into an info tooltip**: "Connect the systems your agents investigate with. Reads go through the credential wall, Landfall never changes your infrastructure, and nothing is sent out without a person's approval." (`IntegrationsPanel.tsx:85`) => by the count: "Reads use the credential wall. Landfall never changes your systems."; on Chat: "Nothing is sent without a person's approval."
- **Text that must stay visible**: "failing" state, load errors.
- **Responsive**: 1440 grid plus pane; 1024 full-width grid, drawer on click; 390 two-column cards, sheet.
- **Done when**: no pane open on load; the 390 catalog is readable.

### Provider detail panel
- **Where**: right pane; `F/integrations/ProviderDetail.tsx`.
- **Verdict**: Restructure (becomes the drawer). **Priority**: P0. **Effort**: M.
- **What is wrong**:
  - Field help lives only in `placeholder={f.help}` (`:81`): it vanishes on typing and truncates (integrations-1440.png).
  - Jargon footer "Test validates live against the provider (approve on ✓); Save persists the config ..." (`:193`).
  - "Scopes / capabilities" repeats the header's "Chat" as a chip (`:158`).
  - AWS: 3-line paragraph (`AwsProviderDetail.tsx:69`); GitHub: grey inline paragraphs (`GitHubConnection.tsx:166`).
- **Target design**: Header (logo, name, status dot, Setup docs), fields with an InfoTip per label, then Test and Save. Under any secret field one visible line.
```
(S) Slack  o not configured  [Setup docs]  [x]
Bot token * (i) [xoxb-.............]
 Stored in the vault. Never shown again.
[Test connection] [Save integration]
```
- **Actions**: visible: "Save integration" (primary), "Test connection" (secondary), "Setup docs" (link). Removed: capability chips, footer.
- **Text to remove**: "Scopes / capabilities" section.
- **Text to move into an info tooltip**: footer (`:193`) => on Test "Checks credentials live. Saves nothing.", on Save "Secrets go to the vault.", header "Agents read through the credential wall."; AWS paragraph => on "IAM role (recommended)": "Short-lived credentials only."; each `help` => label InfoTip.
- **Text that must stay visible**: required marker; "Stored in the vault. Never shown again."; "failed" detail; show-once token notices.
- **Responsive**: 1280 and up docked; below, drawer 480px with scrim and focus return; under 720 full-screen, sticky Save.
- **Done when**: no placeholder carries required help; 390 never overlays the catalog.

### Marketplace
- **Where**: `...&section=marketplace`; `F/marketplace/MarketplacePanelView.tsx`.
- **Verdict**: Merge into Integrations. **Priority**: P1. **Effort**: M.
- **What is wrong**:
  - 38 buttons: "Setup guide" and "Uninstall" on every card (notes.md).
  - A multi-kind source repeats per kind (`marketplaceGroups.ts:32`): Datadog under Metrics and Logs, each with Uninstall.
  - "Bundled" on every card (`:73`); names truncated ("Microsoft Az...").
- **Target design**: Each vendor once. Enablement is a "Use in investigations" switch in the provider detail (admins only); kinds as small text. Keep "Hosted by you", drop "Bundled".
```
Datadog       Use in investigations [on] (admins)
Disable? Hides Datadog from every investigation.
         Remove its connection first. [Cancel][Disable]
```
- **Actions**: visible: the switch. Overflow: Setup guide. Removed: card Install and Uninstall.
- **Text to remove**: "Bundled" (`:73`); "Installed 10/12/2026 by x" (`:106`).
- **Text to move into an info tooltip**: "Data sources your investigators can read from." (`:138`) => "Sources agents can read."; "Only organization admins can install or uninstall." (`:140`) => disabled switch "Admins only."
- **Text that must stay visible**: "Uninstalling a source hides it from every investigation in this organization; a source with connections must have them removed first." (`:138`), as the confirmation above.
- **Responsive**: as catalog.
- **Done when**: each vendor once; no card with two buttons.

### Vendor Status Watch
- **Where**: `...&section=vendor-status`; `F/vendor-status/ProviderWatchPanel.tsx`.
- **Verdict**: Merge into Integrations (provider card). **Priority**: P1. **Effort**: M.
- **What is wrong**:
  - "Vendor Status Watch is not turned on for your organization yet. Write to ..." prints on all 4 rows (`:68`, integrations-vendorwatch-1440.png) and names a personal address (`:20`).
  - Raw unstyled `select` and `button`, inline styles (`:62-100`, `NotifiedMatchesInbox.tsx:19`).
  - Already a catalog card: two entry points.
- **Target design**: A provider card; its detail shows one banner when not entitled, else a compact table. Unresolved notifications show as a card badge and a "Needs attention" list atop the detail.
```
Vendor Status Watch          (card badge: 2)
 Not turned on. [Request access]
 Stripe  * BLIND since 9/13   Watch [off]
```
- **Actions**: visible: Watch switch per row, "Declare incident" per notification, "Request access". Removed: Update and Stop watching buttons.
- **Text to remove**: the per-row repeat; "No unresolved vendor status notifications." (`NotifiedMatchesInbox.tsx:14`, hide at zero).
- **Text to move into an info tooltip**: "Watch a third party's own published status and, when it intersects ..." (`:110`) => "Matches vendor outages to your Architecture Map."
- **Text that must stay visible**: "Blind since 9/13/2026" in red (a blind watch must not look healthy); "Inferred" versus "Confirmed dependency".
- **Responsive**: table stacks under 720.
- **Done when**: the not-on message shows once; no personal email in the UI.

### Declare incident dialog
- **Where**: header button; `F/org/DeclareIncidentDialog.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: a 28-word subtitle precedes the first field (`:110`, declare-dialog-1440.png); "(optional)" on two labels (`:129,:148`) while one field is required; a textarea for someone under stress.
- **Target design**: One required field, severity ("Not sure yet" default), "Add details" disclosure. Enter submits.
```
Declare an incident (i)
What is happening? *  [ e.g. Checkout errors ]
Severity [ Not sure yet v ]  > Add details
                  [Cancel] [Declare incident]
```
- **Actions**: visible: "Declare incident" (primary), "Cancel" (ghost).
- **Text to remove**: both "(optional)" labels.
- **Text to move into an info tooltip**: "Opens a room for it. You are recorded as the person who declared it ..." (`:110`) => "You are recorded as the declarer."
- **Text that must stay visible**: "Give the incident a short name so people know what the room is for." (`:46`) as "Add a short name."; the 200-character error.
- **Responsive**: 520px modal at 1440 and 1024; 390 bottom sheet, fixed primary.
- **Done when**: 2 fields in the first view; no subtitle.

## Auth and public pages
Shared responsive: 400px `.card` (`W/styles.css:32`); at 390 padding 1.25rem not 2rem. No subtitle may restate its title.

### Sign in (and SSO continue)
- **Where**: `/`; `W/features/auth/LoginForm.tsx`, `SsoContinue.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: two stacked links (`LoginForm.tsx:125`); twelve-dot password placeholder (`:115`); SSO paragraph repeats its button (`SsoContinue.tsx:36`); `OrgPicker` and `OrgAuthGate` are dead code, only in comments (`OnboardingFlow.tsx:9`).
- **Target design**: Email, password with "Forgot?" on the label row, primary Sign in, footer "Create account", error inline.
```
Email [ ]  Password  Forgot? [ ]  [ Sign in ]  Create account
```
- **Actions**: visible: "Sign in" (primary); "Forgot?", "Create account" (links). Removed: dead picker files.
- **Text to remove**: dot placeholder; "Your organization signs in through {provider}. You'll be sent there ..."
- **Text to move into an info tooltip**: none.
- **Text that must stay visible**: server error; "That sign-in didn't complete. Please try again."
- **Responsive**: shared. **Done when**: one error location.

### Register
- **Where**: `/?start=create`; `W/features/auth/RegisterForm.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: "Next, you'll name your organization." (`:56`); privacy sentence under the button (`:97`).
- **Target design**: Sign-in shape, rule as hint.
```
Email [ ]  Password [ ]  At least 12 characters.  [ Create account ]
```
- **Actions**: visible: "Create account" (primary); Sign in, Privacy (links).
- **Text to remove**: "Next, you'll name your organization."
- **Text to move into an info tooltip**: "What we collect is in our privacy notice." => link "Privacy notice".
- **Text that must stay visible**: "At least 12 characters."
- **Responsive**: shared. **Done when**: no subtitle.

### Reset password
- **Where**: `/?resetPassword=1&token=`; `ResetPasswordForm.tsx`, `ResetPasswordConfirmForm.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: subtitle restates the button (`ResetPasswordForm.tsx:45`); the 12-character rule appears only as a placeholder (`ResetPasswordConfirmForm.tsx:46`); the malformed state says "Request a new one from the sign-in page." with no link (`ResetPasswordPage.tsx:24`).
- **Target design**: Email and one button; visible hint on confirm; "Request a new link" button on the dead end.
```
Email [ ]  [ Send reset link ]   Back to sign in
```
- **Actions**: visible: "Send reset link" or "Set new password" (primary); "Back to sign in" (link).
- **Text to remove**: "Enter your email and we'll send you a reset link."
- **Text to move into an info tooltip**: none.
- **Text that must stay visible**: "If {email} has an account, a reset link is on its way. Open it on this device." (`:32`); "Link expired or already used".
- **Responsive**: shared. **Done when**: the dead end has an action.

### Create organization and Choose organization
- **Where**: `W/onboarding/CreateOrg.tsx`, `SelectOrganization.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: subtitles restate titles (`CreateOrg.tsx:70`, `SelectOrganization.tsx:23`); picker rows print `slug · role` under every name.
- **Target design**: Create: name, address preview with "Edit", primary. Choose: names with role as a small tag.
```
Name [ Acme Inc. ]  app.landfalls.ai/o/acme  Edit  [ Create organization ]
```
- **Actions**: visible: "Create organization" (primary); "+ New organization" (link).
- **Text to remove**: "This is where your team's work will live."; "Pick an organization to continue, or create a new one."
- **Text to move into an info tooltip**: row slug => "Address: acme".
- **Text that must stay visible**: "Use 2 to 63 characters: lowercase letters, numbers and hyphens." (`CreateOrg.tsx:116`).
- **Responsive**: shared. **Done when**: no subtitles.

### Invite accept
- **Where**: `/invitations/accept?token=`; `W/invitations/AcceptInvite.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: up to four cards in sequence (Joining, password, contact, "You're in!"); state-restating sentences (`:118`, `:199`); the contact step shows ordering controls to a new member.
- **Target design**: Drop the success card: after password and the optional contact step, redirect. Contact: email and optional phone, ordering under "Change order".
```
Password [ ]  At least 12 characters.  [ Set password ]  Skip for now
```
- **Actions**: visible: "Set password" or "Save" (primary); "Skip for now", "Not now" (links).
- **Text to remove**: "Accepting your invitation."; the "You're in!" card.
- **Text to move into an info tooltip**: "You can change it any time in Your settings." (`:178`) => "Edit later in Your settings."
- **Text that must stay visible**: "Only used if you are put on call." (`:178`); "Invitation problem" errors.
- **Responsive**: shared. **Done when**: at most two screens after the link.

### Verify email
- **Where**: `/?verifyEmail=1&token=`; `W/pages/VerifyEmailPage.tsx`.
- **Verdict**: Polish. **Priority**: P2. **Effort**: S.
- **What is wrong**: success adds "The AI investigators are now available in your incidents." (`:47`); failure stacks error, a conditional paragraph, a button and "Back to Landfall" (`:74`).
- **Target design**: Success: title and "Continue". Failure: error and one action ("Send me a new link" if signed in, else "Sign in").
```
We could not confirm this address.  [ Send me a new link ]
```
- **Actions**: visible: one primary per state.
- **Text to remove**: "The AI investigators are now available ..."; "Sign in, and you can ask for a new link from here."; "Back to Landfall".
- **Text to move into an info tooltip**: none.
- **Text that must stay visible**: the error; "We sent a new link. It replaces any earlier one, so use the newest email."
- **Responsive**: shared. **Done when**: one action per state.

### Share redeem
- **Where**: `/o/:slug/incidents/:id/share/redeem?ticket=`; `W/pages/RedeemSharePage.tsx`.
- **Verdict**: Polish. **Priority**: P1. **Effort**: S.
- **What is wrong**: two stacked cards; `muted small` text breaks mid-word (`styles.css:107`) on the page guests see first; the lede repeats the title (`:127`).
- **Target design**: One card: "Continue as {email}" primary, an "or" divider, name field, "Join as guest".
```
[ Continue as dana@acme.com ] --or-- Name [ ] [ Join as guest ]
```
- **Actions**: visible: "Continue as ..." or "Join as guest" (primary); "Sign in" (link).
- **Text to remove**: "You've been invited into a live incident war room. The link is single-use." (`:127`).
- **Text to move into an info tooltip**: "That's the account this link was created for ..." (`:141`) => "Signs you in; no password needed."
- **Text that must stay visible**: "Guest access covers this incident only." (`:154`); "This link has expired or was already used. Ask for a fresh one."
- **Responsive**: shared. **Done when**: no mid-word breaks; one card.

### CLI auth
- **Where**: `/cli-auth?port=&nonce=`; `W/features/auth/CliAuthHandoff.tsx`.
- **Verdict**: Polish. **Priority**: P1. **Effort**: S.
- **What is wrong**: `AuthBrandHeader` (`:225`) puts a mascot, a 400px-wide 16:9 GIF (about 225px) and a punchline above the card (`styles.css:49-95`): about 320px before Connect, near the fold at 1366x768 (inferred from CSS sizes); loading text "Looking up which account ..." (`:273`).
- **Target design**: Wordmark only; confirm card first.
```
Connect the command line?  [ Connect as dana@acme.com ]  Switch | Cancel
```
- **Actions**: visible: "Connect as {email}" (primary); "Switch account", "Cancel" (links).
- **Text to remove**: GIF and "Every incident is a voyage." here; the two loading sentences (`:273-274`).
- **Text to move into an info tooltip**: none.
- **Text that must stay visible**: who and which org it signs in (`:231`); the org-mismatch warning; "You can close this tab and return to your terminal."
- **Responsive**: shared. **Done when**: Connect within the first 480px at 1366x768.

### Connect-assistant consent
- **Where**: `/?connectAssistant=1&req=`; `W/pages/ConnectAssistantPage.tsx`.
- **Verdict**: Restructure. **Priority**: P1. **Effort**: M.
- **What is wrong**:
  - Card in card: `Shell` wraps in `.card` (`:364`), the warning is another (`:275`): about 270px of text in a 400px column.
  - About 170 words before Approve, incl. a 25-word "can never" paragraph (`:340`).
  - The signed-out button goes to `/` with no `returnTo` (`:228`), so the promised return here may not happen; CLI auth passes `href.signIn(destination)`. Verify.
- **Target design**: One 480px card: fact rows (Delivers to: host in warning colour; Covers: every incident or one; Can: read), acknowledgement off by default, one safety line, Approve and Decline fixed at the bottom.
```
Connect an assistant to Acme
! Unverified app. Approve only if you know claude.example.com
Covers every incident  Can read (i)  [ ] Record "seen" (i)
Read-only. It cannot run, approve, page or message.
[ Approve ] [ Decline ]
```
- **Actions**: visible: "Approve" (primary), "Decline" (secondary).
- **Text to remove**: "Sign in to Landfall the way you normally do, and you will be returned ..." (`:225`; use "Sign in to continue.").
- **Text to move into an info tooltip**: `SCOPE_TEXT` details (`:104`) => "Lists incidents, status, investigation and brief."; "Post an acknowledgement under your name. Changes nothing else."
- **Text that must stay visible**: destination host; "Unverified app."; coverage; "Read-only. It cannot run, approve, page or message anyone." (full list in the tooltip).
- **Responsive**: shared; buttons fixed at the bottom.
- **Done when**: Approve visible without scrolling at 1366x768; no nested card.

## Summary table

| Page | Verdict | Priority | Effort | One-line change |
|---|---|---|---|---|
| Home | Restructure | P1 | M | 3 KPIs, 3 panels, drop demo replay |
| Incidents list | Restructure | P1 | L | Dense table, filters, search, age, commander |
| Demo sheet | Polish | P2 | M | Shorter intro, hide Coming soon |
| On-call | Restructure | P1 | L | Tabs, source chip, test drawer |
| Integrations | Restructure | P0 | L | One filtered catalog, nothing preselected |
| Provider detail | Restructure | P0 | M | Drawer below 1280, help in InfoTips |
| Marketplace | Merge into Integrations | P1 | M | Each vendor once, enable switch |
| Vendor Status Watch | Merge into Integrations | P1 | M | Provider card, one not-on banner |
| Declare incident | Polish | P2 | S | Drop subtitle, details disclosure |
| Sign in | Polish | P2 | S | One card, delete dead picker |
| Register | Polish | P2 | S | Drop subtitle |
| Reset password | Polish | P2 | S | Visible rule, dead-end link |
| Create and choose org | Polish | P2 | S | Remove subtitles |
| Invite accept | Polish | P2 | S | Drop success card |
| Verify email | Polish | P2 | S | One action per state |
| Share redeem | Polish | P1 | S | One card, fix mid-word breaks |
| CLI auth | Polish | P1 | S | Remove the GIF |
| Connect assistant | Restructure | P1 | M | Single card, fixed buttons |
