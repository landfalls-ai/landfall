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
  row('GET', `${I}/artifacts`, 'ok', 'warroom.ts'),
  // `fetchArtifactBlob(openUrl)`: a server-derived path under the incident's
  // artifacts — the one row whose tail is not a fixed literal.
  row('GET', `${I}/artifacts/${ID}(?:/[A-Za-z0-9._~-]+)*`, 'ok', 'warroom.ts'),
  row('GET', `${I}/widgets/${ID}/data`, 'ok', 'warroom.ts'),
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
  row('GET', `/o/${SLUG}/admission-policy`, '401', 'admission.ts'),
  row('PATCH', `/o/${SLUG}/admission-policy`, '401', 'admission.ts'),
  // ---- governance ---------------------------------------------------------
  row('GET', `/o/${SLUG}/governance-settings`, '401', 'governance.ts'),
  row('GET', `${I}/governance`, 'ok', 'governance.ts'),
  row('POST', `${I}/edge/proposals/${ID}/vote`, 'ok', 'governance.ts'),
  // ---- on-call ------------------------------------------------------------
  row('GET', `${I}/oncall/join-states`, 'ok', 'oncall.ts'),
  row('GET', `${I}/oncall/schedule-resolution`, 'ok', 'oncall.ts'),
  row('POST', `${I}/oncall/schedule-resolution`, 'ok', 'oncall.ts'),
  // ---- paging / comms -----------------------------------------------------
  row('GET', `${I}/comms/paging-links`, 'ok', 'paging.ts'),
  row('POST', `${I}/comms/messages`, 'ok', 'paging.ts'),
  row('POST', `${I}/comms/messages/${ID}/(?:approve|send)`, 'ok', 'paging.ts'),
  row('GET', `/o/${SLUG}/integrations/paging-writes`, '401', 'paging.ts'),
  row('POST', `/o/${SLUG}/integrations/${ID}/write-enable`, '401', 'paging.ts'),
  // ---- voice --------------------------------------------------------------
  row('POST', `${I}/voice/token`, 'ok', 'voice.ts'),
  row('POST', `${I}/voice/recording/(?:start|stop)`, 'ok', 'voice.ts'),
  row('GET', `${I}/voice/summary`, 'ok', 'voice.ts'),
];

/** The row for `(method, pathname)`, or `undefined` — the caller refuses. */
export function matchProxyRow(method: string, pathname: string): ProxyRow | undefined {
  return PROXY_ALLOWLIST.find((r) => r.method === method && r.pattern.test(pathname));
}
