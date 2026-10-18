# Pre-merge review: Phase 4 (Setup and settings), branch `20261018-ui-overhaul-p4`

Reviewed `git diff origin/dev...HEAD` (`dafaadb9` to `2183947b`: `c321fd09` the audit `routine=hide`
filter, `cdd375e6` the phase, `2183947b` small fixes; 125 files, +13,066 / -4,781) against `spec.md`
US5 and FR-004, FR-005, FR-011, FR-013, FR-023 to FR-028, FR-032, FR-033, `plan.md` (Phase 4 file
map), `research.md` R6, R7, R9, R12, R13, `contracts/ui-components.md`, `contracts/api-query-params.md`,
`contracts/routes-and-aliases.md`, `tasks.md` T055 to T071 and `review-phase-1.md`, on 2026-10-18.
Five area readers (integrations, on-call, sign-in and SSO, the other settings sections, Your settings
and the new ds pieces) compared every call site with `origin/dev`; every finding below was then checked
again in the source, and the layout and focus claims in the browser.

What was run, all from this worktree:

- `NX_DAEMON=false NX_DB_CACHE=false pnpm nx run-many -t lint typecheck test -p core-api warroom-ui org-ui web edge`:
  green. warroom-ui 157 suites / 1,754 tests, org-ui 82 / 1,113, web 22 / 259, edge 95 / 1,043,
  core-api 382 / 4,140; lint and typecheck green for all five.
- `NX_DAEMON=false pnpm nx run edge:build`: green (renderer bundle built, `apps/edge/test/org-pages.spec.tsx`
  passes with the grouped settings navigation and the `general` alias).
- `pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand apps/core-api/test/integration/audit.integration-spec.ts`
  (Testcontainers, heap flag): 6 / 6 green. It has no `routine` case (finding 17).
- A live check in Chrome: this worktree's web app on :5200 (Vite, stopped by port afterwards) against
  the local API on :3002, signed in through the app's own sign-in form as the harness account
  (`libs/diagnosis-agent/local-harness/bootstrap.ts`; the saved `session.json` named in the brief does
  not exist and the one in another worktree had expired). The :3002 API runs `dev`'s server code, so
  the routine filter was checked by tests, not live (the page did send `routine=hide`; the API ignored
  it). Every Settings section, the invite drawer, the New maintenance window drawer, the Agent
  instructions SaveBar, the Audit log, the Integrations catalog with Datadog, Vendor Status Watch, AWS
  and GitHub details, On-call Schedules / Escalation / Routing, the Source popover, the Approve
  auto-paging dialog, and Your settings Profile / Contact / Connected assistants / API keys at 1440 px;
  Settings (Members, Sign-in and SSO, Governance, Agent instructions dirty, Audit log), Integrations
  with a detail open, On-call Routing, and Your settings Profile and Contact in a same-origin iframe at
  390 x 719; Settings Governance, Integrations with a detail open and On-call at 1024 x 719. Probes
  were run inside each document: horizontal overflow, elements wider than the viewport, `h1` count,
  unlabelled inputs, `title` attributes, primaries, dialog names and focus, `elementFromPoint` under
  the SaveBar. Nothing destructive was submitted; every dialog was cancelled. `/me/assistants`
  answered 404 from the older running API (the route exists in
  `apps/core-api/src/mcp-gateway/assistants.controller.ts:44`; not a branch defect).

Verified and fine (so nobody re-checks them):

- **Requests and guards unchanged.** Members: `sendInvitation(slug, email, role)` posts `{ email, role }`
  with `admin|responder|viewer`, default `responder`; revoke is the same `DELETE /invitations/:id`,
  now behind a confirmation; the guided-demo gate (`OrgDashboardPage.tsx:494`, `finishDemo(..., 'skipped')`,
  Start the tour / Skip) is intact and now replaces only the invite button. Maintenance windows: create
  payload keys identical and asserted by tests; the new Edit sends a PATCH matching the server's merge;
  enable patches `{ enabled }` only. Governance: `on|shadow|off` in that order through the same
  `setAdmissionPolicy` PATCH; bars keep `kinds.incident.bars[cls].corroborators` under a closed
  Advanced; the old locked column was a permanently checked disabled checkbox (no data); admin-admit,
  retraction delivery and chat grace (`chatQuestionGraceMs`, now under Agent instructions, admin
  branch only) unchanged. Workflows: `putWorkflowConfig` unchanged, collapsing hides rows only, the
  test asserts the PUT body. Agent instructions: everything BeaconSettings and InstructionsSettings
  had (default instructions, fixed security rules, guidance textarea with counter and maxLength,
  version line, Revert, 409 notice with Reload, per-component sections with the pick-list rules,
  versions list, `baseVersion`, member read-only view) is present; one
  `putInstructions(slug, { body, componentSections, baseVersion })`; the "cannot grant access or skip
  human approval" line is visible. Sign-in and SSO: `api/tenant-idp.ts`, `scim.ts`, `sso.ts`,
  `guestJoin.ts` untouched and every call site sends the same body (configure with `replace`, rotate
  `{ clientSecret }`, activate / revalidate / disable / delete, claim / verify / revoke domain,
  enable / disable SCIM, set / remove mapping, legacy `setSsoConfig`, `setGuestJoin`); `idpSteps`
  matches the server state machine (eight status / testedAt pairs tested); the client secret is
  cleared when sent and the SCIM token lives only until Done; the break-glass line is visible;
  `2183947b` closes the Enter double-submit (`IdentityProviderSettings.tsx:231`). On-call:
  `api/nativeOnCall.ts` untouched; schedule create / rename / archive (now confirmed), `saveLayers`
  with the same layer fields, overrides, policies, rules, toggle, `testRouting`, reorder (non-catch-all
  ids by `position`, catch-all excluded and unmovable) and `setOnCallSource` identical; Escalation is
  admin-only for members (`parseOnCallTab`), Routing read-only; validation runs before every request
  and errors are visible; the auto-paging approval copy is the two visible paragraphs of the dialog,
  equal to the old `AUTOPAGE_COPY` (checked live). Integrations: `useIntegrations`, `api/marketplace.ts`,
  GitHub connect / save / disconnect, vendor watch PUT / DELETE and declare POST unchanged; every old
  provider branch (github, buzz, kubernetes, mysql, aws, generic) is reached, plus hidden-source and
  vendor-status; every marketplace listing has a card (`describeProviders('telemetry')` minus
  uninstalled, which come back as hidden cards). Your settings: `updateProfile({ displayName })`,
  the same `landfall.theme` key and `data-theme` attribute, `saveMyContact(slug, toInput(draft))` with
  the order taken from the visible rows after keyboard and pointer moves alike (committed only on drop;
  Esc cancels without touching the draft), `revokeAssistant(id)`, `createApiKey(slug, name)`,
  `revokeApiKey(slug, id)`, the key value shown once with Copy and a visible "will not be shown again".
  No remediation, comms, credential or tenant path is touched; the server guards are unchanged.
- **Audit server change.** `auditWhere` keeps `tenantId` first, adds `OR [targetId null, NOT [...endsWith]]`
  only for `routine=hide`, and the cursor path wraps it in `AND`, so nothing collides; the default
  (no param) is byte-for-byte today's `where`; `routine` accepts only `hide` (400 otherwise) on list
  and export; the export's recorded filter includes it; `audit-where.spec.ts` covers the shape.
- **Aliases and old addresses.** `general` -> Sign-in and SSO, `beacon` / `instructions` -> Agent
  instructions, unknown / `billing` / none -> Members (`settingsSections.ts`, tested; Edge
  `org-pages.spec.tsx`); `section=marketplace` -> the catalog, `section=vendor-status` -> the catalog
  with Vendor Status Watch open (`IntegrationsTabs.tsx`); `security` is unchanged (checked live). No
  importer of `BeaconSettings`, `InstructionsSettings`, `MarketplacePanel`, `MarketplacePanelView`,
  `marketplace.css` or `members/Invitations` remains in `libs/` or `apps/`.
- **Live at 1440.** One `h1` per page; no horizontal overflow on any page or drawer; every input
  labelled; the only `title` attributes are the rail's two buttons, Export and "Type: All" (same as
  their text) and the SortableList grips (finding 12); the invite, maintenance-window and provider
  drawers open with focus on their `h2` title and return focus to the opener on Esc (checked with real
  clicks); the Approve auto-paging dialog opens with focus on Cancel; the Source popover returns focus
  to its chip; the Agent instructions SaveBar appears when dirty and Discard restores the text; the
  Datadog, AWS and Vendor Status Watch details show "Stored in the vault. Never shown again." as
  visible text under each secret field; the AWS detail shows no stored secret; Governance is one
  sentence, three labelled radios, the "A person is always required" line and a closed Advanced.
- **Live at 390 and 1024.** No horizontal overflow on any of the eleven views probed; the settings
  nav becomes a "<section>, change section" menu button; the Members and Audit tables stack as
  label-value rows; the provider detail is a full-screen sheet (386 x 715) whose body does not scroll
  sideways for the generic form; the SaveBar sits above the phone bar (`bottom` 784 = phone bar top);
  On-call's three tabs and the Source chip fit; the Your settings tab strip fits 390 with 2 px to spare.
- **CSS scoping.** Every new selector is prefixed (`.integ-`, `.oc-`, `.st-`, `.ss-`, `.ys-`, `.cd-`,
  `.ds-sortable`, `.sl-`); the two `components.css` additions (`.ds-field-labelrow > .ds-field-label`,
  `.ds-choice-label { margin: 0 }`) only neutralise the web app's global `label` margin;
  `styles.css`'s `:not(:where(.ds-btn))` keeps the legacy submit rule's specificity and is applied to
  all four occurrences.
- **e2e specs.** `settings-scoping.e2e.ts` and `tour.e2e.ts` match the UI (grouped nav role and
  labels, Members default with `members-panel`, the SSO owner notice, sentences in the audit table,
  "Denied only" switch, Export menu, `routine=hide` on the export).
- **Deviations the implementer recorded**, judged: a modal `ConfirmDialog` for row-menu deletes is
  right (Cancel first, one danger button, focus on Cancel); `Tabs variant="segmented"` for Appearance is
  acceptable (recorded in 20); the schedules layout stacking at 1440 is acceptable (22); the Menu hiding
  disabled Move items is acceptable (21); the Contact `data-testid`s were replaced by `role="alert"` and
  `aria-invalid` assertions, which Field renders, so inline errors stay proven; the secret hint
  wording is accurate (36); the Invitations, Marketplace and Beacon + Instructions merges lose nothing
  (above). One recorded deviation is not true: see 19.

## Findings

### 1. MUST-FIX: members lost Vendor Status Watch (the inbox and Declare incident) and the marketplace listing

`libs/org-ui/src/features/integrations/IntegrationsPanel.tsx:157, 174-176`, with
`apps/core-api/src/integrations/integrations.controller.ts:60-61`,
`apps/core-api/src/vendor-status/vendor-status.controller.ts:14-16`, `apps/web/src/shell/railNav.tsx:52`
and `origin/dev:libs/org-ui/src/features/integrations/IntegrationsTabs.tsx:46-71`.

`GET /o/:slug/integrations` is admin-only at the class level; the vendor-status routes are member-level
(declaring from a match is deliberately "admin or member"), and `GET /marketplace` is a member read. On
`dev` the Integrations tab rendered its three tabs independently of the catalog, so a responder who saw
"Could not load your integrations" on the catalog tab could still open Vendor Status Watch, read the
"Needs attention" inbox and press Declare incident. The new panel returns
`<ApiErrorNotice .../>` the moment `useIntegrations` fails, the vendor-status card never renders for a
member, `useVendorStatusMatches` is only enabled when the providers list contains `vendor-status`, and
the rail still shows Integrations to everyone.

Scenario: a responder clicks Integrations (or follows a `?tab=integrations&section=vendor-status` link
from a notification) and gets one error notice: no outages, no inbox, no Declare.

Fix: when the providers read is refused, still render the catalog from the marketplace listings and
the vendor-status providers (the card set members may use), or render `VendorStatusDetail` directly
for `section=vendor-status`; otherwise record an explicit decision that Integrations is admin-only and
hide the rail entry for members in the same PR. Add the member case to `IntegrationsPanel.test.tsx`.

### 2. SHOULD-FIX: the contact prompt banner paints over the SaveBar at every width

`libs/org-ui/src/features/contact/contact.css:54-58` (`.ct-banner`: fixed, `bottom: 16px`,
`z-index: 40`) and `libs/org-ui/src/features/shared/layout.css:174-177, 198-200` (`.sb-bar`: sticky,
`z-index: 3`, `bottom: var(--phone-bar-h)` under 720 px).

Measured live with the Agent instructions form dirty. At 390: the SaveBar sits at 710-784 (correctly
above the phone bar), the banner at 536-651 x 16-370, and `elementFromPoint` at the Save button returns
`div.ct-banner`: Save cannot be tapped. At 1440: the banner spans x 360-1080, the SaveBar x 428-1148;
"Discard changes" is under the banner and Save clears its right edge by 4 px. Every person who has not
yet given contact details (the banner's audience, so every new member) meets this on the first settings
form they edit. Phase 1's review (finding 4) asked for one shell-published bottom inset for exactly this
pair; the SaveBar got the phone-bar case, not the banner case.

Fix: publish `--shell-bottom-inset` from the shell (phone bar height plus the banner's height while it
is shown) and let `.sb-bar`, `.ct-banner` and `.wr-root` read it; or, cheaper, hide the banner while a
SaveBar is dirty, or raise the SaveBar above the banner (`z-index: 41`) and give the banner
`bottom: calc(16px + var(--savebar-h))` when one is present. Add the dirty-form case to the SaveBar
browser checklist.

### 3. SHOULD-FIX: the provider detail never docks at 1366 or 1440 with the default rail

`libs/org-ui/src/features/integrations/ProviderDetailHost.tsx:17-25` and
`IntegrationsPanel.tsx:166-169, 273`.

`DOCK_MIN_WIDTH = 1280` is compared with the width of `.integ-root`, not the viewport. Measured live:
the area is 1,196 px at a 1,440 px window with the expanded rail (FR-002 expands it from 1,280) and
916 px at 1,024, so the detail is a Drawer at every width the spec names; the dock needs about a
1,524 px window. Research R6 and the plan say "docked from 1280 px", and the point of docking was that
on a desktop a click on a card should not cover the catalog. Today the whole `integ-dock` path is
unreachable on a 1,440 laptop unless the person collapses the rail.

Fix: keep measuring the area (the comment's reason is sound) but set the threshold to what the layout
needs, about 1,100 px (a 640 px catalog at three cards per row plus the 420 px dock and the gap), or
measure the viewport at 1,280 as the contract says; update `ProviderDetailHost.test.tsx` and R6.

### 4. SHOULD-FIX: the audit log's exact time and raw request live only in hover tooltips on non-focusable elements

`libs/org-ui/src/features/settings/AuditLogPanel.tsx:100-104, 112-114` with
`libs/warroom-ui/src/ds/Tooltip.tsx:54` (`Trigger asChild`).

The When cell renders `relativeWhen()` ("4 min ago") and puts `toLocaleString()` in a Tooltip wrapped
around a `<time>`; the What cell puts `auditRawLabel(r)` (method, path and the ids the sentence drops)
in a Tooltip around a `<span>`. Neither element is focusable, and the Tooltip contract says touch never
opens it and it is "never the only place information lives" (R12, FR-033). `dev` showed the full
date-time in the cell. Scenario: an admin on a phone or keyboard reads "3 h ago" on every row of a
security investigation and cannot get the actual time, nor the claim or window id the sentence left out.

Fix: show the absolute time visibly (relative on one line, `toLocaleString()` muted beneath, or the
absolute value in the cell and the relative one in the tooltip) and give each row a visible way to the
raw request (a muted second line, or a per-row disclosure), or at least make both triggers focusable.

### 5. SHOULD-FIX: `describeAuditEntry` says the wrong thing for four routes and never reads the outcome

`libs/org-ui/src/features/settings/auditDescribe.ts:85, 128, 170, 343` against
`apps/core-api/src/edge/edge.controller.ts:273`, `heartbeats/heartbeat-ping.controller.ts:21`,
`remediation/remediation.controller.ts:49-56` and `libs/observability/src/audit/audit.interceptor.ts`.

- `:85` `POST /\/edge\/lines(\/.+)?$/` also matches `POST .../edge/lines/:claimId/ruled-out`, so ruling
  a line out reads "Shared a line of inquiry through an agent".
- `:170` `'*' /^\/heartbeats(\/.+)?$/` matches `POST /o/:slug/heartbeats/:name/ping`, an external
  monitor's periodic check-in: every ping reads "Changed a heartbeat monitor", and because the path has
  a variable segment the server filter cannot hide it (its suffix would be `/ping`).
- `:128` `POST .../remediation/proposals/.+` reads "Recorded a decision on a suggested fix"; the only
  POST sub-routes are the retired approve / execute that answer 410. Nothing is recorded.
- `:343` the sentence ignores `entry.outcome`. The interceptor records every thrown error as `denied`,
  so a member's refused `DELETE .../maintenance-windows/w1` reads "Deleted a maintenance window" and a
  409 on `PUT /instructions` reads "Changed the agent instructions"; the "Denied" badge is a separate
  column that stacks onto its own line under 480 px.

Fix: a `ruled-out` rule before `:85` ("Ruled out a line of inquiry"), a `heartbeats/.+/ping` rule
("A heartbeat monitor checked in") and `/ping` considered for `ROUTINE_AUDIT_TARGET_SUFFIXES`, drop or
rename the retired-route rule, and prefix "Tried to " (or "Refused: ") when `outcome === 'denied'`,
each with a case in `auditDescribe.test.ts`.

### 6. SHOULD-FIX: the Edit schedule drawer keeps edits the person cancelled

`libs/org-ui/src/features/oncall/OnCallTab.tsx:133, 144-146, 325-327, 338`.

`editDraft` is reset only when `detailQ.data` changes; Cancel, Esc and the scrim all run
`setScheduleDrawer(null)` and nothing else. Scenario: an admin opens Edit schedule, types a new name,
cancels; on reopening the field still shows the discarded name with Save enabled (`scheduleChanged`),
and one Enter saves a rename that was cancelled. Policies and rules get this right (their `onCancel`
nulls the draft). Fix: reset `editDraft` from `detailQ.data` on every close path, or when the drawer
opens.

### 7. SHOULD-FIX: the schedule list jumps on every schedule switch at 1,100 px and up

`OnCallTab.tsx:109, 251` with `oncall.css:732-742`. Verified in code, not rendered (no schedule exists
locally).

`oc-split--solo` is applied when `!(summary && detailQ.data)`, and `detailQ` has no `placeholderData`,
so while the next schedule's detail loads `detailQ.data` is undefined, the list leaves its 280 px column
to become a centred 560 px block, then snaps back. Fix: apply `--solo` only when `schedules.length === 0`,
or give `detailQ` `placeholderData: keepPreviousData`.

### 8. SHOULD-FIX: two always-open inline forms remain on On-call, against FR-005, and the deviation is unrecorded

`libs/org-ui/src/features/oncall/ShiftsAndOverrides.tsx:132-160` (Add override: Who covers / From / Until /
Add override) and `LayersEditor.tsx:266-310` (the layers editor). T059 says create forms open in
Drawers; Add override is a create form. The trade-off is real (the timeline's "override this window"
prefill scrolls into this form; layers are a whole-set editor read against the calendar), and the rows
wrap (`.oc-row`, `oncall.css:71-77`) so nothing overflows. Either move Add override into a Drawer that
the prefill opens, or record both as deliberate deviations in `plan.md`.

### 9. SHOULD-FIX: Sign-in and SSO menu items are no longer disabled while a request is in flight

`libs/org-ui/src/features/settings/ScimSettings.tsx:233-234` (Rotate token, Disable SCIM),
`IdentityProviderSettings.tsx:176` (Re-validate), `DomainClaims.tsx:136-139` (Remove domain). `dev`
disabled every one of these buttons with `disabled={busy}`; the ds `Menu` supports `disabled` on an item
(`Menu.tsx:21`) and the items do not pass it. Scenario: Rotate token on a slow network, reopen the
menu, Rotate again: two `POST /scim/enable`, two `setRevealed`, and if the first response lands last
the "shown once" dialog shows a token the second rotation has already invalidated. Fix:
`disabled: busy` on each item.

### 10. SHOULD-FIX: after "Run a test sign-in" the Activate step never appears without a full reload

`IdentityProviderSettings.tsx:187-216` with `apps/core-api/src/tenant-idp/tenant-idp.service.ts:378-384`.

The test opens the provider in another tab via `openExternal`; the callback records `testedAt`
server-side, but the panel never re-reads the provider, so "Test" stays the next step and the Activate
button, now rendered only for the next step, never shows. `dev` had the same stale read but always
showed a disabled "Activate for everyone", which at least named what came next. Fix: re-read
`getIdentityProvider` on `visibilitychange` / `focus` once a test has been started, or a "Check again"
button in the Test step's notice.

### 11. SHOULD-FIX: a failed revoke closes the confirm dialog and reports off-screen; the dialog's consequence is not its description

`libs/org-ui/src/features/settings/ConnectedAssistants.tsx:104-109`, `ApiKeys.tsx:149-154`,
`libs/org-ui/src/features/shared/ConfirmDialog.tsx:28-35`, `libs/warroom-ui/src/ds/Modal.tsx:57-64`.

Both `revoke()`s do `catch { setError(...) } finally { setRevoking(false); setConfirming(null); }`.
Scenario: twenty keys, the person at the bottom of the list at 390, the DELETE fails (403, network):
the dialog vanishes, the row is still there, and the danger Notice renders above the table out of view,
so they believe it worked or retry blindly. Separately, ConfirmDialog renders the consequence as plain
`<p>`s and Modal sets no `aria-describedby` (Radix sets it only for a `Dialog.Description`), so a screen
reader hears "Revoke access, dialog. Cancel, button" and never "It stops working immediately". Fix:
close only on success; give `ConfirmDialog` an `error?: string` rendered as `Notice tone="danger"` above
the actions and keep it open; add a `description` to `Modal` that renders `Dialog.Description` (or point
`aria-describedby` at the message `div`), and pass it from ConfirmDialog. While there, ignore
`onCancel` while `busy` (Esc and the overlay still close a dialog whose Cancel is disabled).

### 12. SHOULD-FIX: the keyboard-reorder instructions exist only in a `title` and in hidden text

`libs/warroom-ui/src/ds/SortableList.tsx:101` (`title="Drag, or press Space and use the arrow keys"`) and
`:148-150` (dnd-kit's visually hidden `aria-describedby` instructions), used by
`libs/org-ui/src/features/contact/ContactForm.tsx`.

A sighted keyboard user who tabs to "Move Email" sees a grip and nothing that says Space picks it up
and the arrows move it; the only visible cue is the `title`, which R12 rules out (checked live: three
`title` attributes on the Contact page, all these). Fix: one visible `ds-field-hint` under the list
("Drag a row, or focus its grip, press Space, then the arrow keys.") and drop the `title`.

### 13. SHOULD-FIX: in-flight primaries use `disabled` where the contract says `busy`

`libs/org-ui/src/members/MembersPanel.tsx:92` (`disabled={busy}` on Revoke invitation) and `:215`
(`disabled={send.isPending || email.trim() === ''}` on Send invitation),
`libs/org-ui/src/admin/MaintenanceWindowsConfig.tsx:515` (Delete window, `disabled={saving}`),
`libs/org-ui/src/features/settings/ApiKeys.tsx:180` (New key, `disabled={creating || !name.trim()}`),
`libs/org-ui/src/features/vendor-status/NotifiedMatchesInbox.tsx:52` (Declare incident,
`disabled={declaring}`).

`contracts/ui-components.md` (cross-cutting rule from Phase 1's finding 3): the flag a request sets goes
on `busy`, so the button keeps its fill and gets `aria-busy`; `disabled` is "not available". Today each of
these turns into the dashed "unavailable" ghost the moment it is pressed. Fix: `busy={...}` for the
request flag, `disabled` only for the validity condition.

### 14. SHOULD-FIX: the GitHub pane's repository rows overflow the 390 px sheet and their inputs are placeholder-labelled

`libs/org-ui/src/features/integrations/GitHubConnection.tsx:236, 328` (inline
`gridTemplateColumns: '1fr 1fr 1fr auto'`) with placeholders at `:243-260, 331-347`, and
`libs/warroom-ui/src/ds/ds.css:480-485` (`.ds-input { width: 100% }`, no `min-width: 0`). Verified in
code, not rendered (no connected GitHub locally).

Three inputs keep their intrinsic minimum, so the row is about 560 px inside a 354 px sheet body, which
scrolls sideways (the body is `overflow-y: auto`). The layout is pre-existing, but T056 names this file
and the sheet is new. Fix: `minmax(0, 1fr)` tracks (or stack the row under 720 px) plus `min-width: 0`
on `.ds-input`, and wrap each input in `Field` or give it an `aria-label`.

### 15. SHOULD-FIX: the sticky save-bar rule catches every action row in the drawer

`libs/org-ui/src/features/integrations/integrations.css:365-375`: `.integ-in-drawer .integ-actions` is
sticky, full-bleed and bordered. Right for `ProviderDetail.tsx:181` and `GitHubConnection.tsx:406`; it
also hits the AWS mode picker (`AwsProviderDetail.tsx:76`), the GitHub Connect row
(`GitHubConnection.tsx:181`), the wizard (`AwsRoleWizard.tsx:435`) and one row per cluster
(`KubernetesConnectionView.tsx:178`): a phone with three clusters gets three stacked sticky bars at the
sheet's foot. Fix: a dedicated class on the two save rows, or the Drawer `footer`.

### 16. SHOULD-FIX: required formats for generic provider fields now live only in the InfoTip

`libs/org-ui/src/features/integrations/ProviderDetail.tsx:95` (placeholder = `exampleOf(help)`, gone
once typing starts, `undefined` when the help has no "e.g."), `:108` (the rest of the help in the
InfoTip), `:172` (`hint` used only for the secret line). Cases from the adapters: remote-source endpoint
"https://... for HTTP, or grpcs://...:443 for gRPC" (no example extracted, format tip-only), Jira "with
no path", Cortex "full URL including scheme, no path", the PagerDuty policy-id location. R12 and FR-011
keep required formats visible. Fix: for `type: 'url'` fields, and for help that names a scheme or a
format, pass that sentence as the visible `hint`.

### 17. SHOULD-FIX: the routine filter has no integration case and its suffix list drifted from the contract

`apps/core-api/test/integration/audit.integration-spec.ts` (no `routine` anywhere),
`apps/core-api/src/audit/audit-query.service.ts:30-38`, `contracts/api-query-params.md:38-40`.

The unit spec proves the `where` shape; nothing exercises the controller's 400 or a real row through
Prisma's `endsWith`, which is what the filter rests on. The contract lists five suffixes "plus the
cluster agent heartbeat path"; the code has seven: `/agents/v1/heartbeat`, `/agents/v1/poll` (not under
`/o/:slug`; rows exist only if the agent-token guard sets a tenant on the request, which the
implementer's local count suggests it does) and `/oncall/schedule-resolution`, which also hides the
POST that appends `oncall.schedule.resolved` (acceptable: `useOnCallSchedule.ts` fires it on every room
mount, so it is machine traffic too, but say so). Fix: one integration case (seed one
`.../edge/heartbeat` row and one ordinary row; default returns both, `routine=hide` one,
`routine=x` 400, export the same) and bring the contract up to the seven suffixes with the reason for
each.

### 18. SHOULD-FIX: "0 years ago"

`libs/org-ui/src/features/settings/yourSettingsModel.ts:19-22`: for 360 to 364 days
`months = floor(d / 30) = 12` skips the months branch and `years = floor(d / 365) = 0`, so the Last used
column reads "0 years ago". Fix: branch on `d < 365` for months (cap at 11) and only then years; add
the case to `yourSettings.test.tsx`.

### 19. NOTE: the recorded deviation "dnd-kit not used, a hand-rolled SortableList" is not what shipped

`libs/warroom-ui/src/ds/SortableList.tsx:19-37` imports `DndContext`, `KeyboardSensor`, `PointerSensor`
from `@dnd-kit/core` and `useSortable`, `sortableKeyboardCoordinates`, `arrayMove` from
`@dnd-kit/sortable`, exactly as R13 and T070 prescribe; the dependencies were already declared in
`libs/warroom-ui/package.json:9-11` (no diff) and resolve in the Edge bundle (build green). The keyboard
model (Space / Enter pick up, arrows move, Space / Enter / Tab drop, Esc cancels), the assertive live
region and the pointer sensor (4 px activation, `touch-action: none` on the grip, 44 px under coarse
pointers) are dnd-kit's. Correct the record in the PR and the plan; nothing to change in code beyond 12
and the reduced-motion note in 35.

### 20. NOTE: segmented Tabs for Appearance

`libs/org-ui/src/features/settings/ProfileSettings.tsx:122-132`: `role="tablist"` of `role="tab"` with
no tabpanel and no `aria-controls` (no `idPrefix`). ARIA does not require `aria-controls` on a tab, so
not a hard violation; arrow keys select immediately, which matches radio convention and previews the
theme. A screen reader says "Light, tab, 1 of 3, selected" for a preference, and the contract lists
`Choice type="radio"` for a single choice. Acceptable; a `radiogroup` variant of the segmented control
would be more honest. Record only.

### 21. NOTE: Move up / Move down vanish at the ends of the routing-rule list

`libs/org-ui/src/features/oncall/RoutingRulesPanel.tsx:423-430` passes `disabled`; `ds/Menu.tsx:73, 156`
filters disabled items out. A non-catch-all rule always keeps Delete, so no menu is ever empty; the rank
number shows the position; reorder is keyboard reachable. Acceptable. The contract says disabled means
unavailable, so if the Menu ever renders disabled items the panel needs no change; the choice is the
Menu's, not this area's.

### 22. NOTE: Overrides and Layers below the calendar at 1440

`oncall.css:721-753`: `.oc-split` is `280px | minmax(0, 1fr)` from 1,100 px and `.oc-detail-grid` is
`auto-fit minmax(min(100%, 440px), 1fr)`, so the two sit side by side once the detail column reaches
about 904 px and stack below that; with the expanded rail at 1,440 the column is narrower, so they
stack. The calendar keeps `overflow-x: auto` inside `min-width: 0` columns and gets the full width,
which it needs. Acceptable; judged from CSS and the empty state, not with a real schedule.

### 23. NOTE: the grouped settings nav collapses to a menu at 1024

`libs/org-ui/src/features/shared/SettingsLayout.tsx:37, 68` (`SETTINGS_NAV_COLLAPSE_PX = 960`). Measured
live: at 1,024 the rail is compact (56 px) and the layout root is 916 px, so the side nav becomes a
"Governance, change section" button. FR-004 is met (the menu lists the groups with separators), but one
of the four spec widths loses the side nav by 44 px. Consider 900, or measure before the page padding.

### 24. NOTE: ConfirmDialog focus after a successful revoke lands on `<body>`

`load()` removes the row (and its trigger, the remembered opener) before `setConfirming(null)`, so
`returnFocus.ts:46` finds nothing to focus. The old inline `ConfirmAction` had the same loss. If
wanted: focus the table region (`.ds-table-scroll`, already `tabIndex=0`) after a revoke.

### 25. NOTE: a SCIM or domains load failure reads as "Not turned on" / "None" inside a closed row

`ScimSettings.tsx:59-63, 81, 286` (`scimMeta` says "Not turned on" whenever `!entitled`, including when
`getOrganization` / `getSubscription` failed; the error Notice renders inside the closed `<details>`),
`DomainClaims.tsx:59-65` (a list failure becomes `[]`). `dev` was wrong in the same way (no error at
all), so not a regression, but the summary now states a false fact. A `loadFailed` state with meta
"Could not load" that also opens the row would close it. Also, the SCIM not-entitled notice names
`jhonny@landfalls.ai` (unchanged from `dev`), while T058 removed the hardcoded address from the
vendor-status banner; worth the same treatment.

### 26. NOTE: the guest-access consequence moved into the InfoTip

`libs/org-ui/src/admin/GuestJoinConfig.tsx:26-28` (visible: "On. Guests can join with share links.")
and `:77` (InfoTip: "Guests join by name, without an account, by share link."). "Without an account" is
the consequence R12 wants visible. One wording change: "On. People without an account can join by
share link."

### 27. NOTE: more than one primary can show on Sign-in and SSO once the identity-provider feature is on

Each component pins one primary (`SecurityPanel.test.tsx`), but the IdP step button
(`IdentityProviderSettings.tsx:187-216`), "Claim this domain" (`DomainClaims.tsx:107`, the row auto-opens
once a domain exists) and "Enable SCIM" (`ScimSettings.tsx:209`) can be visible together (FR-013).
Decide whether a disclosure body is its own view; if not, demote Claim and Enable SCIM to outline while
the IdP has a next step. Not visible locally (the feature is off on this deployment).

### 28. NOTE: audit log details

- `auditDescribe.ts:387-395` returns "Someone" / "An agent" for actors with no display name while the
  Who filter (`placeholder="Person or agent id"`) matches `actorId` exactly; a short id for
  `actorType !== 'human'` or a row action "Filter by this actor" would connect them.
- `readAuditViewFromUrl` (`AuditLogPanel.tsx:38`) honours only `outcome=denied`, so an old shared
  `outcome=allowed` link opens unfiltered; the Incident id filter can be cleared but not entered.
- The row header (`<th scope="row">`) is the relative time; the contract's "first column is the
  human-readable name" meant the subject. Fine for a log, worth a word in the contract.
- The Export trigger has `title="Export"` equal to its text (harmless).

### 29. NOTE: Members details

`membersModel.ts:40` keeps `expired` invitations as rows with no action (the server's revoke needs
`pending`, `invitations.service.ts:259-266`), so they cannot be cleared or re-sent; the pending count
is not shown (the title counts active members); the invite form no longer runs native `type=email` /
`required` validation (Enter is caught by `enterRuns`, the footer button is `type="button"`), so a
malformed address goes to the server and comes back as an `ApiErrorNotice`. None is a regression.

### 30. NOTE: Maintenance windows details

One-off times are now parsed as UTC (`utcInputToIso`, `MaintenanceWindowsConfig.tsx:138`) where `dev`
used `new Date(local).toISOString()` (the browser zone) under a "Start (UTC)" label: payload keys
unchanged, stored values for the same typed input change by the browser offset; deliberate and right,
say so in the PR. `clockToMinutes` now rejects `24:00` and duration is capped at 1,440, matching
`libs/contracts/src/maintenance-windows.ts:24`. The delete confirmation is inline
(`:512-521`, "Delete this window? [Delete window] [Cancel]"), which meets FR-024. No test submits create
or edit through the Drawer (`createMaintenanceWindow` is mocked and never asserted).

### 31. NOTE: Workflows leftovers

`WorkflowSettings.tsx:92` keeps the operation description only in `option title=` (pre-existing, R12);
`:144` `aria-controls={bodyId}` points at an element that is not rendered while collapsed.

### 32. NOTE: Agent instructions has two save models on one page

`ChatQuestionGraceConfig.tsx:131-137` saves on blur / Enter inside a section whose other fields wait
for the SaveBar; "Revert to default" is now a draft change (`dev` saved `''` at once), documented in
the file header and undone by Discard. Acceptable; a line in the InfoTip ("saved as you leave the
field") would stop the surprise.

### 33. NOTE: Integrations details

- `IntegrationsPanel.tsx:108` `title={`${badge} need attention`}`: the number is visible, its meaning is
  not (R12); add the sr text the state label already has at `:122`.
- `UseInInvestigations.tsx:87-91` "Admins only" is tooltip-only on the locked switch (moot while 1
  stands; if members are let in, make it a visible hint).
- "Uninstalled <date> by <who>" (old `MarketplacePanelView.tsx:105-110`) is gone from
  `UseInInvestigations.tsx` and its test was deleted without replacement; one line under the switch
  when `changedAt` is set.
- The address does not carry the selected provider (`IntegrationsTabs.tsx:43-45` drops `section` on the
  first change), same as `dev`'s catalog, but the old Marketplace and Vendor tabs did survive a reload.
- The hidden-source detail has no docs link though `docsPath` is carried (`catalogFilters.ts:114`).
- `ProviderDetailHost.tsx:20-25` falls back to 1,280 and treats 0 as wide, so at 390 with a warm cache
  and `?section=vendor-status` the first frame can render the dock before the ResizeObserver reports.
- `IntegrationsPanel.tsx:170-171` fetches matches on every Integrations visit (no entitlement check on
  `listMatches`), one extra read.

### 34. NOTE: On-call details

`PoliciesPanel.tsx:280-284` replaces the default policy's menu with a spacer, so "Choose another default
first" (on `dev` a `title` on a disabled button, itself an R12 violation) is now said nowhere; keep
Archive and show a Notice on select. `RoutingRulesPanel.tsx:85, 171` dropped the second half of the
PagerDuty hint ("the id only names which policy's people to page"), a format line that fits
`Field.hint`. "Test rules" shows only when rules exist (`:473-477`); harmless. No test asserts
`reorderRoutingRules(slug, ids)` at the API boundary after a Move (`oncall.mount.test.tsx:50` mocks it
and never picks Move); one mount case would close it. `ScheduleTimeline.tsx:290-296` dropped the
"Click a shift for who and when" hint; the section keeps its `aria-label` and every shift is a named
button, so the non-visual path is intact.

### 35. NOTE: Your settings details

`YourSettingsPage.tsx:40` still renders the old `.od-tabs` strip (the dashboard and Integrations tests
assert `not.toContain('od-tabs')`); measured at 390 the last tab's right edge is 368 of 370, so it fits
by 2 px and would scroll without a fade on a 360 px phone; `Tabs` in link mode is the migration. The
PageHeader title truncates to "Your settin..." at 390 because the long meta
(`name · org · role`) shares the row. `yourSettings.css:129-139` (`.ys-confirm*`) and `:162`
(`.ys-group-row th`) are dead; `.ys-name-sub` is declared twice (`:111, :194`). The drag transition is
dnd-kit's inline 200 ms transform with no `prefers-reduced-motion` rule (`SortableList.tsx:91`,
`sortable.css`); pass `transition: null` under the media query. `ConfirmDialog.tsx:31` keys paragraphs
by their text.

### 36. NOTE: the secret hint says "Never shown again.", T056 said "Shown once."

`ProviderDetail.tsx:34`, `IdentityProviderSettings.tsx:243, 327`, visible as a Field hint (not a
tooltip). It is the accurate sentence: the server never returns a secret value
(`integrations.service.ts:271, 603`), so "shown once" would have been wrong. Record the deviation in
the task.

### 37. NOTE: a `/widget-data` (org-less) route is not in the routine suffixes

Mentioned by the settings reader; not measured. If it is audited under a tenant and frequent, it
belongs with `/widgets/data`.

## Verdict

**Merge after fixes.** The phase does what US5 asks: one Integrations catalog with nothing preselected,
grouped settings with one way to save per section, confirmations on every destructive action the spec
names (SC-007 met on the reviewed pages: window delete, assistant and key revoke, rule delete, schedule
and policy archive all ask first), the audit log in sentences with routine traffic hidden by default,
Governance in one sentence, Members before the invite form, and the Beacon + Investigation merge with
nothing lost; every request still carries the same payload and every admin-only control is still
behind `isAdmin` with the server unchanged; no page scrolls sideways at 390, 1024 or 1440; the Edge
panel builds and its suites pass; the new ds pieces are built on dnd-kit and Radix as planned.

One thing must be fixed before merge because it takes a member-level capability away: a responder can
no longer reach Vendor Status Watch's inbox or declare an incident from a vendor outage (1). Of the
SHOULD-FIX items, 2 (the contact banner over the SaveBar) and 3 (the dock that never docks) change how
the phase reads on the first day for every new member and every desktop admin, and 4 and 5 are the
difference between an audit log that can be trusted and one that cannot; the rest are each a few lines
and cheapest now. The NOTE items are recorded for the task list, the contract files and the PR body
(19, 30 and 36 are corrections to the record rather than code).

## Disposition

Fixes landed on the branch before merge; each line names the finding, what happened and where.

1. Fixed. A member (or anyone whose read of the admin-only provider list is refused) gets a read-only catalog from the marketplace listings (`memberProviders` in `catalogFilters.ts`, `MemberProviderDetail.tsx`); Vendor Status Watch, its inbox and Declare incident work from the card and from `section=vendor-status`. Member-path tests in `IntegrationsPanel.test.tsx`.
2. Fixed. `.ct-has-banner .sb-bar` lifts the SaveBar above the contact banner by `--ct-banner-h` (fallback 72 px) plus 16 px, and above the phone bar under 720 px (`layout.css`, test `layout.css.test.ts`).
3. Fixed. `DOCK_MIN_WIDTH` is 1100 px on the area, so 1366 and 1440 windows dock with the rail expanded; 1280 and 1024 use the drawer. R6 and T056 updated.
4. Fixed. The exact time is visually hidden text in the When cell, and the What sentence is a native disclosure that shows the exact time and the raw request (`AuditLogPanel.tsx`, `.st-raw` in `settings.css`).
5. Fixed. Ruled-out, heartbeat check-ins and the retired approve/execute routes read correctly; a denied entry reads "Tried to ..." or "Refused: ..." (`auditDescribe.ts`, about 40 new cases).
6. Fixed. The Edit schedule draft is refilled from the saved schedule on open and on every close path (`OnCallTab.tsx`).
7. Fixed. `keepPreviousData` on the schedule detail; the stale pane is dimmed, `inert` and `aria-busy` until the next one arrives, so an edit cannot land on the wrong schedule.
8. Fixed. Add override and Layers each open in a Drawer from a button; a calendar pick opens Add override prefilled (`ShiftsAndOverrides.tsx`, `LayersEditor.tsx`).
9. Fixed. SCIM, Re-validate and Remove domain menu items are disabled and their handlers guarded while a request runs; mount tests cover a double rotate.
10. Fixed. After a test sign-in starts, the provider is re-read on focus and visibility, with a "Check again" button, so Activate appears without a reload.
11. Fixed. A failed revoke stays in the dialog with its error; `ConfirmDialog` has an `error` prop, ignores Escape and the scrim while busy, and is described by its message. Follow-up: a `description` prop on the ds `Modal`.
12. Fixed. A visible hint line under a sortable list of two or more rows; the grip `title` is dropped.
13. Fixed. Members, maintenance windows, API keys and Declare incident use `busy` for the in-flight primary and `disabled` only for validity.
14. Fixed. GitHub rows have labelled inputs and stack one field per line under 560 px of pane width; Remove buttons name their row.
15. Fixed. Only the provider detail's own footer (`integ-actions--footer`) is sticky in the drawer.
16. Fixed. Fields with a required format show a short visible hint; the longer help stays in the InfoTip (`formatHintOf` in `fieldHelp.ts`).
17. Fixed. Four integration cases cover `routine=hide` against real rows, the cursor path, the export and the 400 (10/10 pass). The contract lists the suffixes in code; `/ping` (heartbeat check-ins) was added as an eighth, opt-in like the rest, and `/oncall/schedule-resolution` also hides its POST.
18. Fixed. Months are capped at 11 until a full year; cases for 360, 364, 365 and 730 days.
19. Recorded. The deviation note was wrong: `SortableList` uses dnd-kit through warroom-ui.
20 to 23. Recorded as acceptable (segmented Appearance control, Move items hidden at the ends, Overrides and Layers below the calendar at 1440, the settings nav as a menu at 1024).
24. Recorded, follow-up: return focus to the row's menu button after a successful revoke.
25. Recorded, follow-up: a SCIM or domains load failure should say it failed rather than "Not turned on" or "None".
26 to 35. Recorded; details kept above for the follow-up list.
36. Recorded: "Never shown again." is the intended wording.
37. Recorded, follow-up: the org-less `/widget-data` route is not in the routine suffixes.
