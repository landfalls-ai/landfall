// proxy-allowlist.ts — every HTTP call the shared war-room surface may make
// through the daemon (specs/20260914-090029-edge-desktop-parity,
// contracts/transport-seam.md §3; generated 2026-09-14 from
// `libs/warroom-ui/src/api/*.ts`).
//
// ⚠️ THIS IS THE WHOLE SECURITY BOUNDARY OF `api.request`. The renderer is a
// sandboxed process displaying text other people wrote; the daemon holds the
// bearer. A proxy that forwarded any path would hand every prompt-injection
// payload the org session. So a row here is the ONLY way a call leaves the
// machine, and `apps/edge/test/proxy-allowlist.spec.ts` walks every exported
// function in the lib's api modules and asserts each one matches exactly one
// row — a new api function without a row fails the build, and a row nothing
// calls is dead weight the same spec flags.
//
// THE GUEST COLUMN. A `/j/<code>` guest holds an 8-hour incident session
// (`aud: landfall-edge`) that the control plane accepts on incident routes
// only (`session-auth.guard.ts`, `policies.guard.ts`). Rows marked `'401'`
// need an organization session and are refused LOCALLY for a guest, with the
// reason the page shows ("sign in to use this") — never forwarded to fail
// remotely with a message the user cannot act on. `'403'` is the one row that
// needs `admin`, refused the same way.
//
// NO ROW APPROVES, EXECUTES OR PERMITS ANYTHING (FR-035, constitution
// principle V). The remediation routes are not here and the spec asserts no
// pattern matches `approve`, `execute`, `permit` or `/remediation/`.

export type ProxyMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ProxyRow {
  method: ProxyMethod;
  /** Matched against the PATHNAME only (no query, no fragment). */
  pattern: RegExp;
  /** `org`: needs the organization session. `incident-or-org`: an incident
   * session is accepted too. */
  session: 'org' | 'incident-or-org';
  /** What a guest gets: proxied, or refused locally with this status. */
  guest: 'ok' | '401' | '403';
  /** Answered from the mirror when the daemon follows that incident. */
  mirror?: true;
  /** Where in the lib this row comes from — for the generator spec's report. */
  source: string;
}

const SLUG = '[^/]+';
const ID = '[^/]+';
/** `I` = `/o/:slug/incidents/:id`. */
const I = `/o/${SLUG}/incidents/${ID}`;

const row = (
  method: ProxyMethod,
  pattern: string,
  guest: ProxyRow['guest'],
  source: string,
  mirror?: true,
): ProxyRow => ({
  method,
  pattern: new RegExp(`^${pattern}$`),
  session: guest === 'ok' ? 'incident-or-org' : 'org',
  guest,
  ...(mirror ? { mirror } : {}),
  source,
});

export const PROXY_ALLOWLIST: readonly ProxyRow[] = [
  // ---- me / assistants ----------------------------------------------------
  row('GET', '/me/organizations', '401', 'me.ts'),
  row('GET', '/me/assistants', '401', 'assistants.ts'),
  row('DELETE', `/me/assistants/${ID}`, '401', 'assistants.ts'),
  row('POST', '/mcp/authorize/decision', '401', 'assistants.ts'),
  // ---- incidents (org-wide) ----------------------------------------------
  row('GET', `/o/${SLUG}/incidents`, '401', 'incidents.ts'),
  row('POST', `/o/${SLUG}/incidents`, '401', 'incidents.ts'),
  // The resource page (feature 20260921-112107). The entity key travels as a
  // query parameter, not a path segment, because an id may contain slashes.
  row('GET', `/o/${SLUG}/resources`, '401', 'resources.ts'),
  // ---- the room itself ----------------------------------------------------
  row('GET', `${I}/events`, 'ok', 'incidents.ts', true),
  row('POST', `${I}/events`, 'ok', 'incidents.ts'),
  row('GET', `${I}/state`, 'ok', 'incidents.ts'),
  row('POST', `${I}/diagnose`, 'ok', 'warroom.ts'),
  row('GET', `${I}/live-metrics`, 'ok', 'warroom.ts'),
  row('POST', `${I}/edge/share-link`, 'ok', 'warroom.ts'),
  row('POST', `${I}/share`, 'ok', 'warroom.ts'),
  row('POST', `${I}/share/redeem`, 'ok', 'warroom.ts'),
  row('GET', `${I}/edge/presence`, 'ok', 'warroom.ts'),
  row('GET', `${I}/edge/summary`, 'ok', 'warroom.ts'),
  // Feature 20260921-101054 (war-room chat and context). Presence: a panel
  // viewer is counted by the daemon's own join, so these two are here for the
  // web host's sake and are harmless from a panel. Everything else is the
  // room's own scope and governance, reachable by any room member.
  row('POST', `${I}/edge/presence/heartbeat`, 'ok', 'warroom.ts'),
  row('POST', `${I}/edge/presence/leave`, 'ok', 'warroom.ts'),
  row('GET', `${I}/edge/context/search`, 'ok', 'warroom.ts'),
  row('GET', `${I}/context/sources`, 'ok', 'warroom.ts'),
  row('POST', `${I}/context/attachments`, 'ok', 'warroom.ts'),
  // The tail is the attached event's seq. Matched with the generic segment
  // pattern like every other row: the allow-list routes, the controller
  // validates (a non-integer seq is a 400 there, not a silent proxy miss).
  row('DELETE', `${I}/context/attachments/${ID}`, 'ok', 'warroom.ts'),
  // specs/20261003-020000-k8s-cluster-agent (S9): a person adds a Kubernetes cluster to the
  // investigation or takes it out. Server-side the route refuses an edge or guest principal
  // (a person's call), so a panel viewer reaches it only as the member they are.
  // A cluster (`clusters/:id`) or any agent integration (`agents/:integration/:id`, the MySQL agent).
  row('POST', `${I}/(?:clusters/${ID}|agents/${ID}/${ID})/(?:involve|uninvolve)`, 'ok', 'warroom.ts'),
  // A paste becomes an incident artifact (FR-014); the GET rows are above.
  row('POST', `${I}/artifacts`, 'ok', 'artifacts.ts'),
  row('GET', `${I}/artifacts`, 'ok', 'warroom.ts'),
  // `fetchArtifactBlob(openUrl)`: a server-derived path under the incident's
  // artifacts — the one row whose tail is not a fixed literal.
  row('GET', `${I}/artifacts/${ID}(?:/[A-Za-z0-9._~-]+)*`, 'ok', 'warroom.ts'),
  row('GET', `${I}/widgets/${ID}/data`, 'ok', 'warroom.ts'),
  row('GET', `${I}/widgets/${ID}/detail`, 'ok', 'warroom.ts'),
  row('POST', `${I}/widgets/data`, 'ok', 'warroom.ts'),
  row('GET', `${I}/postmortem`, 'ok', 'warroom.ts'),
  row('POST', `${I}/postmortem`, 'ok', 'warroom.ts'),
  row('POST', `${I}/postmortem/export`, 'ok', 'warroom.ts'),
  // ---- vetting ------------------------------------------------------------
  row('GET', `${I}/vetting`, 'ok', 'vetting.ts'),
  row('GET', `${I}/vetting/feed`, 'ok', 'vetting.ts'),
  row('GET', `${I}/vetting/paths`, 'ok', 'vetting.ts'),
  row('GET', `${I}/vetting/attention`, 'ok', 'vetting.ts'),
  row('POST', `${I}/vetting/(?:flag|vote|restore|override|path)`, 'ok', 'vetting.ts'),
  // ---- admission (main-context governance) --------------------------------
  row('GET', `${I}/claims`, 'ok', 'admission.ts'),
  row('GET', `${I}/claims/${ID}/explanation`, 'ok', 'admission.ts'),
  row('POST', `${I}/claims`, 'ok', 'admission.ts'),
  row('POST', `${I}/claims/${ID}/(?:position|verify|withdraw|override)`, 'ok', 'admission.ts'),
  row('POST', `${I}/claims/${ID}/admit`, '403', 'admission.ts'),
  // Feature 20260920-132909 (US2): enabling is the bar-weakening direction,
  // gated server-side the same tier as `admit` (assertOrgAdmin) — a guest can
  // never satisfy it. Disabling only ever restores the stricter default and
  // is gated the same tier as `override`/`position` (any human), so it is
  // 'ok' like the row above it.
  row('POST', `${I}/claims/autonomous-mode/enable`, '403', 'admission.ts'),
  row('POST', `${I}/claims/autonomous-mode/disable`, 'ok', 'admission.ts'),
  row('GET', `/o/${SLUG}/admission-policy`, '401', 'admission.ts'),
  row('PATCH', `/o/${SLUG}/admission-policy`, '401', 'admission.ts'),
  // ---- governance ---------------------------------------------------------
  row('GET', `/o/${SLUG}/governance-settings`, '401', 'governance.ts'),
  row('GET', `${I}/governance`, 'ok', 'governance.ts'),
  row('POST', `${I}/edge/proposals/${ID}/vote`, 'ok', 'governance.ts'),
  // ---- on-call ------------------------------------------------------------
  row('GET', `${I}/oncall/join-states`, 'ok', 'oncall.ts'),
  row('GET', `${I}/oncall/catch-up`, 'ok', 'catchUp.ts'),
  row('GET', `${I}/oncall/schedule-resolution`, 'ok', 'oncall.ts'),
  row('POST', `${I}/oncall/schedule-resolution`, 'ok', 'oncall.ts'),
  // ---- paging / comms -----------------------------------------------------
  row('GET', `${I}/comms/paging-links`, 'ok', 'paging.ts'),
  row('POST', `${I}/comms/messages`, 'ok', 'paging.ts'),
  row('POST', `${I}/comms/messages/${ID}/(?:approve|send)`, 'ok', 'paging.ts'),
  row('GET', `/o/${SLUG}/integrations/paging-writes`, '401', 'paging.ts'),
  row('POST', `/o/${SLUG}/integrations/${ID}/write-enable`, '401', 'paging.ts'),
  // ---- voice --------------------------------------------------------------
  // 2026-09-20 (specs/20260919-voice-passive-presence): the live-caption
  // stream (voice/summary, voice/stream/open, voice/stream/.../chunk|close)
  // was removed — recording is now server-side Egress, never a client
  // pushing its own transcript chunks — so those rows are gone too.
  row('POST', `${I}/voice/token`, 'ok', 'voice.ts'),
  row('POST', `${I}/voice/recording/(?:start|stop)`, 'ok', 'voice.ts'),
  row('GET', `${I}/voice/capabilities`, 'ok', 'voice.ts'),
  row('POST', `${I}/voice/recordings/[^/]+/(?:audio|transcribe)`, 'ok', 'voice.ts'),

  // ---- the organization surface (libs/org-ui/src/api, T077) -------------
  // Every row needs the organization session: a guest joined by link has no
  // business on an org page (FR-005), and the control plane would refuse the
  // incident session on these routes anyway (`session-auth.guard.ts`).
  //
  // NOT here, on purpose (the generator spec names each with its reason):
  // `buzz/approve` (an approval — FR-035's word, and the web's job), the
  // sign-in flows (`/auth/discover`, `/auth/cli-handoff`, `/invitations/accept`),
  // and billing's writes (plan changes and the payment portal stay on the web;
  // the standing no-billing-work directive).
  row('GET', '/me', '401', 'me.ts'),
  row('PATCH', '/me', '401', 'me.ts'),
  row('GET', '/me/api-keys', '401', 'apiKeys.ts'),
  row('POST', '/me/api-keys', '401', 'apiKeys.ts'),
  row('DELETE', `/me/api-keys/${ID}`, '401', 'apiKeys.ts'),
  row('GET', `/o/${SLUG}/agent-definition`, '401', 'agentDefinition.ts'),
  row('PUT', `/o/${SLUG}/agent-definition`, '401', 'agentDefinition.ts'),
  // Feature 20260921-101054 (FR-025): the organization's instructions
  // document. Members read it, admins write it; both need an org session, so
  // a guest is refused locally like every other `/o/<slug>` row.
  row('GET', `/o/${SLUG}/instructions`, '401', 'instructions.ts'),
  row('PUT', `/o/${SLUG}/instructions`, '401', 'instructions.ts'),
  row('GET', `/o/${SLUG}/instructions/versions`, '401', 'instructions.ts'),
  // FR-030: confirming a pending service-to-repository mapping from a change
  // card. A write to the org's integration config, never to the repository.
  row('POST', `/o/${SLUG}/integrations/github/repo-mappings/confirm`, '401', 'warroom.ts'),
  row('GET', `/o/${SLUG}/architecture-map`, '401', 'architectureMap.ts'),
  row('GET', `/o/${SLUG}/architecture-map/sources`, '401', 'architectureMap.ts'),
  row('POST', `/o/${SLUG}/architecture-map/sources`, '401', 'architectureMap.ts'),
  row('GET', `/o/${SLUG}/architecture-map/sources/${ID}`, '401', 'architectureMap.ts'),
  row('DELETE', `/o/${SLUG}/architecture-map/sources/${ID}`, '401', 'architectureMap.ts'),
  row('GET', `/o/${SLUG}/architecture-map/sources/${ID}/download`, '401', 'architectureMap.ts'),
  row('POST', `/o/${SLUG}/architecture-map/elements`, '401', 'architectureMap.ts'),
  row('PATCH', `/o/${SLUG}/architecture-map/elements/${ID}`, '401', 'architectureMap.ts'),
  row('POST', `/o/${SLUG}/architecture-map/relationships`, '401', 'architectureMap.ts'),
  row('PATCH', `/o/${SLUG}/architecture-map/relationships/${ID}`, '401', 'architectureMap.ts'),
  row('POST', `/o/${SLUG}/architecture-map/conflicts/${ID}/resolve`, '401', 'architectureMap.ts'),
  row('GET', `/o/${SLUG}/audit`, '401', 'audit.ts'),
  row('GET', `/o/${SLUG}/audit/export`, '401', 'audit.ts'),
  row('GET', `/o/${SLUG}/integrations/aws/role-setup`, '401', 'aws.ts'),
  row('POST', `/o/${SLUG}/integrations/aws/role-setup`, '401', 'aws.ts'),
  row('DELETE', `/o/${SLUG}/integrations/aws/role-setup`, '401', 'aws.ts'),
  row('GET', `/o/${SLUG}/integrations/aws/role-setup/(?:permission-policy|trust-policy)`, '401', 'aws.ts'),
  row('POST', `/o/${SLUG}/integrations/aws/role-setup/complete`, '401', 'aws.ts'),
  row('POST', `/o/${SLUG}/integrations/aws/connections/${ID}/resource-access-check`, '401', 'aws.ts'),
  row('GET', `/o/${SLUG}/billing/subscription`, '401', 'billing.ts'),
  row('GET', `/o/${SLUG}/billing/plans`, '401', 'billing.ts'),
  row('GET', `/o/${SLUG}/buzz`, '401', 'buzz.ts'),
  row('POST', `/o/${SLUG}/buzz`, '401', 'buzz.ts'),
  row('DELETE', `/o/${SLUG}/buzz`, '401', 'buzz.ts'),
  row('POST', `/o/${SLUG}/buzz/(?:verify|rotate|attestation)`, '401', 'buzz.ts'),
  row('DELETE', `/o/${SLUG}/buzz/attestation`, '401', 'buzz.ts'),
  row('POST', `/o/${SLUG}/triggers/buzz-secret`, '401', 'buzz.ts'),
  row('GET', `${I}/comms/status-update`, '401', 'comms.ts'),
  row('GET', `${I}/comms/messages`, '401', 'comms.ts'),
  // These three reads used a bare `fetch` until 2026-10-18, so the renderer's
  // CSP refused them before they could reach this list
  // (specs/20261018-ui-overhaul/verification-edge-live.md).
  row('GET', `/o/${SLUG}/demo`, '401', 'demo.ts'),
  row('POST', `/o/${SLUG}/demo/start`, '401', 'demo.ts'),
  row('POST', `/o/${SLUG}/demo/${ID}/finish`, '401', 'demo.ts'),
  row('PATCH', `/o/${SLUG}/governance-settings`, '401', 'governanceSettings.ts'),
  row('GET', `/o/${SLUG}/guest-join`, '401', 'guestJoin.ts'),
  row('PUT', `/o/${SLUG}/guest-join`, '401', 'guestJoin.ts'),
  row('GET', `/o/${SLUG}/integrations`, '401', 'integrations.ts'),
  row('GET', `/o/${SLUG}/integrations/github/install-url`, '401', 'integrations.ts'),
  row('POST', `/o/${SLUG}/integrations/${ID}/(?:configure|health-check)`, '401', 'integrations.ts'),
  row('PATCH', `/o/${SLUG}/integrations/${ID}/connections/${ID}/config`, '401', 'integrations.ts'),
  row('DELETE', `/o/${SLUG}/integrations/${ID}/connections/${ID}`, '401', 'integrations.ts'),
  // specs/20261003-020000-k8s-cluster-agent (S2/S3): cluster connections and their agent
  // tokens. Admin-only server-side; the mint answer carries the token once, to the admin.
  // specs/20261003-030000-mysql-signals: the same agent routes for the Kubernetes and MySQL agents.
  row('GET', `/o/${SLUG}/integrations/(?:kubernetes|mysql)/agents`, '401', 'kubernetes.ts'),
  row('POST', `/o/${SLUG}/integrations/(?:kubernetes|mysql)/connections`, '401', 'kubernetes.ts'),
  row('POST', `/o/${SLUG}/integrations/(?:kubernetes|mysql)/connections/${ID}/agent-token(?:/rebind)?`, '401', 'kubernetes.ts'),
  row('DELETE', `/o/${SLUG}/integrations/(?:kubernetes|mysql)/connections/${ID}/agent-token`, '401', 'kubernetes.ts'),
  row('GET', `/o/${SLUG}/invitations`, '401', 'invitations.ts'),
  row('POST', `/o/${SLUG}/invitations`, '401', 'invitations.ts'),
  row('DELETE', `/o/${SLUG}/invitations/${ID}`, '401', 'invitations.ts'),
  row('GET', `/o/${SLUG}/maintenance-windows`, '401', 'maintenance-windows.ts'),
  row('POST', `/o/${SLUG}/maintenance-windows`, '401', 'maintenance-windows.ts'),
  row('GET', `/o/${SLUG}/maintenance-windows/(?:active|suppressed)`, '401', 'maintenance-windows.ts'),
  row('PATCH', `/o/${SLUG}/maintenance-windows/${ID}`, '401', 'maintenance-windows.ts'),
  row('DELETE', `/o/${SLUG}/maintenance-windows/${ID}`, '401', 'maintenance-windows.ts'),
  row('GET', `/o/${SLUG}/marketplace`, '401', 'marketplace.ts'),
  row('POST', `/o/${SLUG}/marketplace/${ID}/(?:install|uninstall)`, '401', 'marketplace.ts'),
  row('GET', `/o/${SLUG}/metrics`, '401', 'metrics.ts'),
  row('GET', `/o/${SLUG}/overview`, '401', 'overview.ts'),
  row('GET', `/o/${SLUG}/memory`, '401', 'org-memory.ts'),
  row('POST', `/o/${SLUG}/memory`, '401', 'org-memory.ts'),
  row('GET', `/o/${SLUG}/memory/entries`, '401', 'org-memory.ts'),
  row('PATCH', `/o/${SLUG}/memory/${ID}`, '401', 'org-memory.ts'),
  row('DELETE', `/o/${SLUG}/memory/${ID}`, '401', 'org-memory.ts'),
  row('GET', `/o/${SLUG}/memory/${ID}/citations`, '401', 'org-memory.ts'),
  // Feature 20261002-second-brain-learning-cycle (contracts/rest.md): the
  // second brain explains itself. Reads, plus two writes that change nothing
  // outside Landfall: retiring a thought (admin, the server checks) and
  // editing an improvement's status, owner, priority or tracker link.
  // Landfall tracks an improvement; no row here carries one out.
  row('GET', `/o/${SLUG}/memory/entries/${ID}`, '401', 'learning.ts'),
  row('POST', `/o/${SLUG}/memory/${ID}/retire`, '401', 'learning.ts'),
  row('GET', `/o/${SLUG}/architecture-map/picture`, '401', 'learning.ts'),
  row('GET', `/o/${SLUG}/architecture-map/elements/${ID}/why`, '401', 'learning.ts'),
  row('GET', `/o/${SLUG}/architecture-map/relationships/${ID}/why`, '401', 'learning.ts'),
  // Business-process impact (specs/20261017-business-process-impact). The
  // incident read and the member's report ride the incident session; the
  // catalog is organization-admin work, so a guest is refused locally.
  row('GET', `${I}/business-impact`, 'ok', 'businessImpact.ts'),
  row('POST', `${I}/process-impact`, '401', 'businessImpact.ts'),
  row('GET', `/o/${SLUG}/architecture-map/processes`, '401', 'businessProcesses.ts'),
  row('GET', `/o/${SLUG}/architecture-map/process-calibration`, '401', 'businessProcesses.ts'),
  row('GET', `/o/${SLUG}/architecture-map/business-status`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/processes`, '401', 'businessProcesses.ts'),
  row('PATCH', `/o/${SLUG}/architecture-map/processes/${ID}`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/processes/${ID}/confirm`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/process-links`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/process-links/${ID}/confirm`, '401', 'businessProcesses.ts'),
  row('DELETE', `/o/${SLUG}/architecture-map/process-links/${ID}`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/process-questionnaire`, '401', 'businessProcesses.ts'),
  row('PUT', `/o/${SLUG}/architecture-map/processes/${ID}/slos/${ID}`, '401', 'businessProcesses.ts'),
  row('DELETE', `/o/${SLUG}/architecture-map/processes/${ID}/slos/${ID}`, '401', 'businessProcesses.ts'),
  row('POST', `/o/${SLUG}/architecture-map/processes/${ID}/subscriptions`, '401', 'businessProcesses.ts'),
  row('DELETE', `/o/${SLUG}/architecture-map/processes/${ID}/subscriptions/${ID}`, '401', 'businessProcesses.ts'),
  row('GET', `/o/${SLUG}/improvements`, '401', 'learning.ts'),
  row('PATCH', `/o/${SLUG}/improvements/${ID}`, '401', 'learning.ts'),
  // The learning review of one incident, read from its postmortem. It quotes
  // the organization's memory and links into the second brain, so it needs the
  // organization session like the comms reads: a guest is refused locally.
  row('GET', `${I}/learning`, '401', 'learning.ts'),
  // Feature 20261017-120818-jira-follow-ups (contracts/http.md): follow-ups on
  // the postmortem and the owner picker's member list. The Jira push is a
  // person's click that drafts, approves and sends one comms message; it is
  // not a remediation. All need the organization session.
  row('GET', `${I}/follow-ups`, '401', 'followUps.ts'),
  row('POST', `${I}/follow-ups`, '401', 'followUps.ts'),
  row('PATCH', `${I}/follow-ups/${ID}`, '401', 'followUps.ts'),
  row('POST', `${I}/follow-ups/candidates/${ID}/dismiss`, '401', 'followUps.ts'),
  row('POST', `${I}/follow-ups/${ID}/jira`, '401', 'followUps.ts'),
  row('GET', `/o/${SLUG}/members`, '401', 'followUps.ts'),
  // specs/20261017-130858-native-oncall (contracts/http.md): native schedules,
  // layers, overrides, escalation policies and the source switch, plus the
  // standing approval of automatic escalation. Organization session only; the
  // server checks the role (admin writes, member reads and self overrides).
  // specs/20261017-oncall-contact-details: a member's own contact details
  // (self routes, no user id) and the admin's states-only status list and
  // audited one-person reveal. Organization session only.
  row('GET', `/o/${SLUG}/me/contact`, '401', 'contact.ts'),
  row('PUT', `/o/${SLUG}/me/contact`, '401', 'contact.ts'),
  row('POST', `/o/${SLUG}/me/contact/skip`, '401', 'contact.ts'),
  row('GET', `/o/${SLUG}/members/contact-status`, '401', 'contact.ts'),
  row('GET', `/o/${SLUG}/members/${ID}/contact`, '401', 'contact.ts'),
  row('GET', `/o/${SLUG}/oncall/native/schedules`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/schedules`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/schedules/${ID}`, '401', 'nativeOnCall.ts'),
  row('PATCH', `/o/${SLUG}/oncall/native/schedules/${ID}`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/schedules/${ID}/archive`, '401', 'nativeOnCall.ts'),
  row('PUT', `/o/${SLUG}/oncall/native/schedules/${ID}/layers`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/schedules/${ID}/shifts`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/schedules/${ID}/timeline`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/schedules/${ID}/overrides`, '401', 'nativeOnCall.ts'),
  row('DELETE', `/o/${SLUG}/oncall/native/schedules/${ID}/overrides/${ID}`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/policies`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/policies`, '401', 'nativeOnCall.ts'),
  row('PATCH', `/o/${SLUG}/oncall/native/policies/${ID}`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/policies/${ID}/archive`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/source`, '401', 'nativeOnCall.ts'),
  row('PUT', `/o/${SLUG}/oncall/native/source`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/escalation-approval`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/escalation-approval`, '401', 'nativeOnCall.ts'),
  row('DELETE', `/o/${SLUG}/oncall/escalation-approval`, '401', 'nativeOnCall.ts'),
  // specs/20261017-oncall-routing-autopage: routing rules, the dry run and the
  // auto-page approval. Organization session only; admin writes, member reads.
  row('GET', `/o/${SLUG}/oncall/native/routing/rules`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/routing/rules`, '401', 'nativeOnCall.ts'),
  row('PATCH', `/o/${SLUG}/oncall/native/routing/rules/${ID}`, '401', 'nativeOnCall.ts'),
  row('DELETE', `/o/${SLUG}/oncall/native/routing/rules/${ID}`, '401', 'nativeOnCall.ts'),
  row('PUT', `/o/${SLUG}/oncall/native/routing/rules/order`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/routing/test`, '401', 'nativeOnCall.ts'),
  row('GET', `/o/${SLUG}/oncall/native/routing/approval`, '401', 'nativeOnCall.ts'),
  row('POST', `/o/${SLUG}/oncall/native/routing/approval`, '401', 'nativeOnCall.ts'),
  row('DELETE', `/o/${SLUG}/oncall/native/routing/approval`, '401', 'nativeOnCall.ts'),
  // Feature 20261002-second-brain-vault (contracts/vault.md section 3): the
  // second brain as a vault. Three reads and no write. The page's path travels
  // as a query parameter (it holds slashes), so the row is the fixed route.
  // The archive is a zip: the panel's transport asks for it as a blob, and one
  // over the transfer limit is refused with `open externally`, like an
  // artifact, so the person downloads it from the web app instead.
  row('GET', `/o/${SLUG}/memory/vault/tree`, '401', 'vault.ts'),
  row('GET', `/o/${SLUG}/memory/vault/page`, '401', 'vault.ts'),
  row('GET', `/o/${SLUG}/memory/vault/archive`, '401', 'vault.ts'),
  row('GET', `/o/${SLUG}/organization`, '401', 'organizations.ts'),
  row('GET', `/o/${SLUG}/admins`, '401', 'organizations.ts'),
  row('GET', `/o/${SLUG}/auth/methods`, '401', 'orgAuth.ts'),
  row('POST', `/o/${SLUG}/scim/(?:enable|disable)`, '401', 'scim.ts'),
  row('GET', `/o/${SLUG}/scim/groups`, '401', 'scim.ts'),
  row('PUT', `/o/${SLUG}/scim/groups`, '401', 'scim.ts'),
  row('DELETE', `/o/${SLUG}/scim/groups`, '401', 'scim.ts'),
  row('GET', `/o/${SLUG}/slo`, '401', 'slo.ts'),
  row('GET', `/o/${SLUG}/slo/${ID}/burn-rate`, '401', 'slo.ts'),
  row('GET', `/o/${SLUG}/self-monitoring/coverage`, '401', 'selfMonitoring.ts'),
  row('GET', `/o/${SLUG}/sso`, '401', 'sso.ts'),
  row('PUT', `/o/${SLUG}/sso`, '401', 'sso.ts'),
  row('GET', `/o/${SLUG}/identity-provider`, '401', 'tenant-idp.ts'),
  row('PUT', `/o/${SLUG}/identity-provider`, '401', 'tenant-idp.ts'),
  row('DELETE', `/o/${SLUG}/identity-provider`, '401', 'tenant-idp.ts'),
  row('POST', `/o/${SLUG}/identity-provider/(?:activate|disable|revalidate|rotate-secret|test)`, '401', 'tenant-idp.ts'),
  row('GET', `/o/${SLUG}/sso-policy`, '401', 'tenant-idp.ts'),
  row('PATCH', `/o/${SLUG}/sso-policy`, '401', 'tenant-idp.ts'),
  row('GET', `/o/${SLUG}/domains`, '401', 'tenant-idp.ts'),
  row('POST', `/o/${SLUG}/domains`, '401', 'tenant-idp.ts'),
  row('DELETE', `/o/${SLUG}/domains/${ID}`, '401', 'tenant-idp.ts'),
  row('POST', `/o/${SLUG}/domains/${ID}/verify`, '401', 'tenant-idp.ts'),
  row('GET', `/o/${SLUG}/vendor-status/providers`, '401', 'vendorStatus.ts'),
  row('PUT', `/o/${SLUG}/vendor-status/providers/${ID}`, '401', 'vendorStatus.ts'),
  row('DELETE', `/o/${SLUG}/vendor-status/providers/${ID}`, '401', 'vendorStatus.ts'),
  row('GET', `/o/${SLUG}/vendor-status/matches`, '401', 'vendorStatus.ts'),
  row('POST', `/o/${SLUG}/vendor-status/matches/${ID}/declare`, '401', 'vendorStatus.ts'),
  row('GET', `/o/${SLUG}/workflow-config`, '401', 'workflows.ts'),
  row('PUT', `/o/${SLUG}/workflow-config`, '401', 'workflows.ts'),
  row('GET', `/o/${SLUG}/workflow-config/operations`, '401', 'workflows.ts'),
];

/** The row for `(method, pathname)`, or `undefined` — the caller refuses. */
export function matchProxyRow(method: string, pathname: string): ProxyRow | undefined {
  return PROXY_ALLOWLIST.find((r) => r.method === method && r.pattern.test(pathname));
}
