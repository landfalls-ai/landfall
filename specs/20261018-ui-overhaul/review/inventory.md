# Web app page inventory (Explore agent, 2026-10-18)

Routing: hand-written query-param parser `apps/web/src/app/routes.ts` (`parseRoute()`, `href.*`), switch in `apps/web/src/App.tsx` (`orgShellPage()`, `renderRoute()`). No 404 page: unknown URL falls to OnboardingFlow. Org pages wrapped in RequireSession. Shell = `.shell` + AppRail + ContactPrompt banner (hidden in live rooms and on Your settings > Contact). Admin = owner|admin (`libs/org-ui/src/hooks/useMyRole.ts`). Flags are server env; frontend hides a surface on 404/disabled.

Short forms: S = slug=<org>, I = incident=<id>, O = /?org=1&S

## Public / auth
- `/` signed out: Sign in (`apps/web/src/pages/OnboardingFlow.tsx` -> `features/auth/LoginForm.tsx`); SSO continue (`SsoContinue.tsx`, TENANT_IDP_ENABLED)
- `/?start=create`: Create your account (`features/auth/RegisterForm.tsx`)
- Reset password request (`ResetPasswordForm.tsx`); `/?resetPassword=1&token=` (`pages/ResetPasswordPage.tsx`)
- Choose an organization (`onboarding/SelectOrganization.tsx`); Create your organization (`onboarding/CreateOrg.tsx`)
- `/?verifyEmail=1&token=` (`pages/VerifyEmailPage.tsx`)
- `/invitations/accept?token=` (`invitations/AcceptInvite.tsx` + `libs/org-ui/src/features/contact/ContactStep.tsx`)
- `/o/:slug/incidents/:id/share/redeem?ticket=` (`pages/RedeemSharePage.tsx`)
- `/cli-auth` (`features/auth/CliAuthHandoff.tsx`); `/auth/sso/complete` (`pages/SsoCompletePage.tsx`)
- `/?connectAssistant=1&req=` OAuth consent (`pages/ConnectAssistantPage.tsx`)

## Org shell pages (TAB_TITLE in `libs/org-ui/src/pages/OrgDashboardPage.tsx`)
- Home/Overview `O` : OrgDashboardPage + `features/org/OverviewPanels.tsx` + `SloPanel.tsx`
- Incidents `O&tab=incidents`: OrgDashboardPage (`IncidentRow`, `CoverageBanner`, `MaintenanceWindowBanner`); "Load more"; Demo button (PRACTICE_ENABLED) + Declare incident
- Demo sheet `&demo=1`: `apps/web/src/features/practice/PracticeCatalogDialog.tsx`, `PracticeSheet.tsx`
- On-call `O&tab=oncall`: `libs/org-ui/src/features/oncall/OnCallTab.tsx` (ScheduleList, ScheduleTimeline, ShiftsAndOverrides, LayersEditor, PoliciesPanel, RoutingRulesPanel, SourcePanel). Members read-only; admins edit.
- Integrations `O&tab=integrations`: `features/integrations/IntegrationsTabs.tsx` -> `IntegrationsPanel.tsx`, detail `ProviderDetail.tsx` / GitHubConnection / BuzzConnection / KubernetesConnection / AwsProviderDetail + AwsRoleWizard
- Marketplace `&section=marketplace`: `features/marketplace/MarketplacePanel.tsx` / `MarketplacePanelView.tsx`
- Vendor Status Watch `&section=vendor-status`: `features/vendor-status/NotifiedMatchesInbox.tsx` + `ProviderWatchPanel.tsx`
- Company second brain `O&tab=grandbo&view=map|list|wiki|architecture|improvements`: `features/grandbo/GrandboPage.tsx`, `SecondBrainMap.tsx`, `BeliefWhyPanel.tsx`, `wiki/WikiView.tsx` (WikiTree, WikiPageView, WikiRail, WikiLocalGraph, WikiSwitcher), `ArchitecturePicture.tsx`, `ImprovementsList.tsx`, `VaultActions.tsx`
- Architecture map `O&tab=architecture`: `features/architecture-map/ArchitectureMapPage.tsx` (Map, Sources, Business tab behind BUSINESS_IMPACT_ENABLED: `BusinessProcessesSection.tsx`, `BusinessProcessesBody.tsx`, `BusinessStatusPanel.tsx`)
- Resources `O&tab=resources&resource=`: `features/resources/ResourcePage.tsx` (not in rail; reached from entity chips)
- Your settings `/?me=1&S&tab=profile|contact|assistants|api-keys`: `pages/YourSettingsPage.tsx`, `features/settings/ProfileSettings.tsx`, `ContactSettings.tsx`, `ConnectedAssistants.tsx`, `ApiKeys.tsx`

## Org settings (admin) `O&tab=settings&section=`
- general: `libs/org-ui/src/admin/GuestJoinConfig.tsx`
- members: `libs/org-ui/src/members/Invitations.tsx` (tour gate while demo unfinished)
- security: `features/settings/SecurityPanel.tsx` -> IdentityProviderSettings, DomainClaims, ScimSettings, `admin/SsoConfig.tsx` (legacy), Break-glass card
- maintenance-windows: `admin/MaintenanceWindowsConfig.tsx`
- governance: `admin/AdmissionPolicyConfig.tsx`, `AdminAdmitConfig.tsx`, `RetractionDeliveryConfig.tsx`, `ChatQuestionGraceConfig.tsx`
- workflows: `features/workflows/WorkflowSettings.tsx`
- beacon: `admin/BeaconSettings.tsx`
- instructions (label "Investigation"): `features/settings/InstructionsSettings.tsx`
- audit: `features/settings/AuditLogPanel.tsx`
- non-admin: `features/settings/SettingsManagedByAdmins.tsx`; `/?security=1` standalone `pages/SecuritySettingsPage.tsx`

## War room (one `apps/web/src/pages/WarRoomPage.tsx`, tabs via `libs/warroom-ui/src/shared/IncidentSubTabs.tsx`)
- Canvas `/?warroom=1&S&I`: header `warroom/WarRoomHeader.tsx` (SeverityControl, StageControl, ResolveControl, CategoryOverrideControl, Share menu); chat `RoomPanel.tsx` (RoomBar, ChatStream, CatchUpCard, ContextStrip, Composer, MentionPicker); canvas `CanvasPanel.tsx`, `CanvasWall.tsx`, `CanvasToolbar.tsx`; canvas side cards OnCallPanel, BusinessImpactPanel, PagingActionsPanel, VettingPanel, PracticeGuideCard, DemoWizard
- Sub-investigation `&sub=`; widget detail `widgets/WidgetInfoPanel.tsx` (SidePanel >=960 else Modal), `widgets/WidgetMenu.tsx`
- Context `/?context=1`: `governance/ContextView.tsx` (LedgerView, NeedsYouStrip, ItemPanel, ProposeForm, AutonomousModeBanner, ContextHeader)
- Postmortem `/?postmortem=1`: `libs/org-ui/src/pages/PostmortemPage.tsx` in `features/shared/DocShell.tsx` (+ LearningReviewSection, FollowUpsSection)
- Comms `/?comms=1`: `libs/org-ui/src/pages/CommsPage.tsx`
- Status `/?status=1`: `libs/org-ui/src/pages/StatusPage.tsx`

## Modals that act like pages
DeclareIncidentDialog, OrgSwitcher (holds Sign out), ShareIncidentDialog, AgentShareDialog, ConnectAssistantAction, UploadArchitectureDocModal, VaultActions Connect dialog, WikiSwitcher, PracticeSheet, ContactPrompt banner.

## Shared UI building blocks
- Tokens `libs/warroom-ui/src/ds/tokens.css` (~174 props: --page-header-h 52px, --page-strip-h 42px, --page-pad-x 24px, --page-pad-y 20px, --prose-max 80ch, --form-max 720px; surfaces, text, accent, semantic, fonts Ploni Esh display; dark via prefers-color-scheme + [data-theme]). `ds/ds.css` 786 lines of ds- primitives. `apps/web/src/styles.css` global `.card` (~72 uses), `.muted`.
- Breakpoints: 720px main (rail -> bottom bar, padding 16px); 640, 480, 1100 (second-brain), 900 (integrations), 860/700 (warroom). Container queries only in governance.css, findingText.css, wiki.css. JS: INFO_DOCK_MIN_WIDTH 960.
- PageHeader `libs/org-ui/src/features/shared/PageHeader.tsx` (.ds-page-header sticky 52px), used in only 3 places. `.ds-content-title`/`.ds-figurehead` 26px in-content h1 for Second brain + Architecture. War room `.wr-header`.
- AppRail `apps/web/src/shell/AppRail.tsx` (56px collapsed / 196px expanded, persisted; `railWidth.ts`).
- NO Tooltip / HelpTip / InfoIcon / Popover / Toggletip component. ~245 native `title=` attributes. Ad-hoc popovers in RoomBar (People/Beacon/Scope), CrewFilter, SeverityControl, CategoryOverrideControl, ResolveControl, MentionPicker, ShareMenu, ScheduleTimeline. `<details>` x11.
- Buttons `libs/warroom-ui/src/ds/Button.tsx`: Button variants primary(59)/outline(90)/ghost(96)/danger(10), small; LinkButton; IconButton (1 use). ~199 raw <button>s with local classes.
- Overflow `ds/Menu.tsx` (WAI-ARIA menu button, "⋯"), used only twice (WidgetMenu, Hidden widgets).
- NO Tabs component: `.od-tabs` (settings, integrations, your settings, architecture), `.wr-subtabs` (IncidentSubTabs), segmented `.sb-view`, `.sb-chips`, `.gov-chips`.
- Cards: `ds/Card.tsx` Card/Well (14 uses) vs global `.card` (~72) vs `.od-panel/.od-stat`.
- NO EmptyState component: `.od-empty`, `.wr-wall-empty`, `.sb-note`, `widgets/emptyState.ts` logic.
- SkeletonLines (29), ApiErrorNotice/SessionExpiredNotice (22). Badge 67, SectionLabel 57, StatusDot 19, Toggle 6, Modal 12, SidePanel 1.
