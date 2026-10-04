// War-room data plane: diagnosis runs, edge presence/activity, live widget
// data, the approval-gated remediation executor, and the postmortem draft.
import { apiBase, authHeaders, fetchJson, fetchVoid, incidentPath, orgPath, parseError, withGetRetry } from './client';
import { warRoomHost } from '../host';
import type { TimelineEvent } from './incidents';
// The post-incident record's shape, from the lib that PRODUCES it — see the
// `Postmortem` declaration below for the drift class this removes (T189).
// Type-only: erased at compile time, so no runtime module enters the bundle.
import type { PostIncidentRecord } from '@landfall/scribe';

// --- diagnosis ------------------------------------------------------------

/**
 * Kick off the server-side run of Beacon, the diagnosis agent.
 *
 * Feature 20260921-101054 (FR-027, research R14): an optional `focus` — the
 * "what do you suspect?" line — travels as the request body `{ focus }`
 * (≤ 500 chars, trimmed here; the server re-validates). With no focus the
 * request has no body at all, exactly as before.
 */
export const DIAGNOSIS_FOCUS_MAX = 500;

export async function startDiagnosis(slug: string, incident: string, opts: { focus?: string } = {}): Promise<void> {
  const focus = (opts.focus ?? '').trim().slice(0, DIAGNOSIS_FOCUS_MAX);
  await fetchVoid(`${incidentPath(slug, incident)}/diagnose`, focus ? { method: 'POST', body: { focus } } : { method: 'POST' });
}

// --- context attachments (feature 20260921-101054, FR-022, research R8) ----
//
// What the room is declared to be about. `POST …/context/attachments`
// validates the ref server-side (a repo on the allow-list, a live map
// element, a connected integration, an artifact of this incident, a tenant
// incident, an ordered window), enriches the label and appends
// `context.attached`; `DELETE …/context/attachments/:attachedSeq` appends
// `context.detached`. Both are attributed to the member by the server.

export type ContextAttachmentKind = 'repo' | 'component' | 'source' | 'window' | 'artifact' | 'past_incident';

export type ContextAttachmentRef =
  | { owner: string; repo: string }
  | { elementId: string }
  | { source: string; connection?: string; account?: string }
  | { since: string; until: string }
  | { artifactId: string }
  | { incidentId: string };

export interface ContextAttachInput {
  kind: ContextAttachmentKind;
  ref: ContextAttachmentRef;
  /** ≤ 120 chars; the server fills it in when omitted. */
  label?: string;
}

export async function attachContext(slug: string, incident: string, input: ContextAttachInput): Promise<TimelineEvent> {
  const body: Record<string, unknown> = { kind: input.kind, ref: input.ref };
  if (input.label && input.label.trim()) body.label = input.label.trim().slice(0, 120);
  return fetchJson<TimelineEvent>(`${incidentPath(slug, incident)}/context/attachments`, { method: 'POST', body });
}

export async function detachContext(slug: string, incident: string, attachedSeq: number): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/context/attachments/${encodeURIComponent(String(attachedSeq))}`, {
    method: 'DELETE',
  });
}

// --- Kubernetes clusters in the investigation (specs/20261003-020000-k8s-cluster-agent, S9) ---
//
// A cluster running the Landfall cluster agent is part of an investigation only while the
// room says so (`cluster.involved`); a person can add one or take it out. Both append to
// the timeline as the member, server-side.

/** `integrationId` names the agent product: absent or `kubernetes` for a cluster, `mysql` for a MySQL agent. */
function agentPath(slug: string, incident: string, connectionId: string, integrationId?: string): string {
  return integrationId && integrationId !== 'kubernetes'
    ? `${incidentPath(slug, incident)}/agents/${encodeURIComponent(integrationId)}/${encodeURIComponent(connectionId)}`
    : `${incidentPath(slug, incident)}/clusters/${encodeURIComponent(connectionId)}`;
}

export async function involveCluster(slug: string, incident: string, connectionId: string, integrationId?: string): Promise<TimelineEvent> {
  return fetchJson<TimelineEvent>(`${agentPath(slug, incident, connectionId, integrationId)}/involve`, { method: 'POST' });
}

export async function uninvolveCluster(slug: string, incident: string, connectionId: string, integrationId?: string): Promise<TimelineEvent> {
  return fetchJson<TimelineEvent>(`${agentPath(slug, incident, connectionId, integrationId)}/uninvolve`, { method: 'POST' });
}

/** One element of the organization's architecture map, as the `+` menu and
 * the `@` picker offer it (the map route is `libs/org-ui`'s; this lib reads
 * only the fields the room needs and never the conflicts or sources). */
export interface ArchitectureElementSummary {
  id: string;
  title: string;
  elementType: string;
  status: string;
}

export async function getArchitectureElements(slug: string): Promise<ArchitectureElementSummary[]> {
  const r = await fetchJson<{ elements?: Array<Partial<ArchitectureElementSummary>> }>(`${orgPath(slug)}/architecture-map`);
  return (Array.isArray(r.elements) ? r.elements : [])
    .filter((e): e is ArchitectureElementSummary => typeof e.id === 'string' && typeof e.title === 'string')
    .filter((e) => e.status !== 'deleted')
    .map((e) => ({ id: e.id, title: e.title, elementType: e.elementType ?? 'component', status: e.status ?? 'active' }));
}

// --- repository mapping confirmation (feature 20260921-101054, FR-030) -----
//
// `ChangeCard`'s "confirm mapping" control (T053/T055): confirming a
// `pending-confirmation` service → repository mapping the change-card reactor
// found. Org-scoped (the mapping lives on the organization's integration, not
// the incident) — `POST /o/:slug/integrations/github/repo-mappings/confirm`,
// audited server-side, appends `repo.mapping.confirmed` to the room.

export async function confirmRepoMapping(
  slug: string,
  input: { service: string; owner: string; repo: string },
): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/integrations/github/repo-mappings/confirm`, {
    method: 'POST',
    body: input,
  });
}

// --- edge presence + activity (feature 006) --------------------------------

/** feature 024: a participant is shown by displayName + initials (never the raw
 * humanActorId). `kind` distinguishes members / guests / agents for badging. */
export type { ParticipantKind } from '@landfall/edge-consolidation';
import type { ParticipantKind } from '@landfall/edge-consolidation';

export interface Presence {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: ParticipantKind;
  status: 'present' | 'away' | 'left';
}

export interface Activity {
  humanActorId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: ParticipantKind;
  doing: string;
}

/** Live LocalStack-backed widgets the canvas polls (feature 022). */
export interface LiveMetricsResponse {
  widgets: Array<{
    id: string;
    type: 'chart' | 'stat';
    title: string;
    status: 'rendered' | 'no-data';
    data: Record<string, unknown>;
    resource: string;
    unit?: string;
  }>;
  fetchedAt: string;
}

export async function getLiveMetrics(
  slug: string,
  incident: string,
  profile?: string,
): Promise<LiveMetricsResponse> {
  const q = profile ? `?profile=${encodeURIComponent(profile)}` : '';
  return fetchJson(`${incidentPath(slug, incident)}/live-metrics${q}`);
}

/**
 * The agent "magic link": a short, single-use join URL (021, shortened
 * per operator directive 2026-08-30 — `shareUrl` is now the bare opaque
 * `/j/<code>` link with no embedded instructions). `instructions` is a fixed
 * bootstrap snippet kept for server-side consumers that embed it in their own
 * text (e.g. an on-call page body) — the war-room share dialog does not use it.
 */
export interface AgentShareLink {
  shareUrl: string;
  instructions: string;
  expiresAt: string;
}

/** Mint a fresh single-use agent share link for this incident. */
export async function createAgentShareLink(
  slug: string,
  incident: string,
): Promise<AgentShareLink> {
  return fetchJson(`${incidentPath(slug, incident)}/edge/share-link`, {
    method: 'POST',
    body: {},
  });
}

/** A human-facing incident share link (feature 037, US4): mint on demand,
 * hand the URL to a teammate or outside responder. */
export interface IncidentShareLink {
  shareUrl: string;
  expiresAt: string;
}

/** Mint a fresh single-use human share link for this incident. */
export async function createIncidentShareLink(
  slug: string,
  incident: string,
): Promise<IncidentShareLink> {
  return fetchJson(`${incidentPath(slug, incident)}/share`, { method: 'POST', body: {} });
}

/** What redeeming a share/invite ticket yields: a session scoped either to
 * the link minter's own account (`member`) or to a named guest (`guest`). */
export interface RedeemedShare {
  accessToken: string;
  /** feature 114: present for `kind: 'member'` only — a guest credential is a
   * different-lifecycle, different-audience token (see
   * incident-share.service.ts's own doc comment), not a renewable web session. */
  refreshToken?: string;
  kind: 'member' | 'guest';
  displayName?: string;
  slug: string;
  incidentId: string;
}

/** Redeem an emailed invite / pasted share link's single-use ticket
 * (feature 037, US3/US4 — the endpoint existed all along; the web page that
 * calls it is feature 048's). Unauthenticated: the ticket is the credential. */
export async function redeemIncidentShare(
  slug: string,
  incident: string,
  ticket: string,
  guestDisplayName?: string,
): Promise<RedeemedShare> {
  return fetchJson(`${incidentPath(slug, incident)}/share/redeem`, {
    method: 'POST',
    body: guestDisplayName ? { ticket, guestDisplayName } : { ticket },
  });
}

export async function getPresence(slug: string, incident: string): Promise<Presence[]> {
  const r = await fetchJson<{ participants?: Presence[] }>(
    `${incidentPath(slug, incident)}/edge/presence`,
  );
  return r.participants ?? [];
}

export async function getActivitySummary(slug: string, incident: string): Promise<Activity[]> {
  const r = await fetchJson<{ items?: Activity[] }>(`${incidentPath(slug, incident)}/edge/summary`);
  return r.items ?? [];
}

// --- web viewer presence (feature 20260921-101054, research R1) -----------
//
// A member with the room open in a browser is present (FR-002). The web
// bundle never joined the edge presence store before this; these two routes
// record a viewer as `web:<sub>:<tabId>` (`kind: member`) so the roster counts
// them, folded to one person per human however many tabs they hold. The Edge
// desktop panel does not call either: its viewer is counted by the daemon's
// own join.

/** Record this tab as present. Called on mount and every 30 s while the room
 * is open, under the store's 45 s staleness window. */
export async function heartbeatPresence(slug: string, incident: string, tabId: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/edge/presence/heartbeat`, {
    method: 'POST',
    body: { tabId },
  });
}

/** Mark this tab away. The host's `presence.leave` wraps this for unload,
 * where a plain request may be cancelled by the navigation. */
export async function leavePresence(slug: string, incident: string, tabId: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/edge/presence/leave`, {
    method: 'POST',
    body: { tabId },
  });
}

// --- room search (feature 20260921-101054, FR-019, research R15) ----------
//
// The member's room search rides the edge context search the CLI already
// uses (`GET …/edge/context/search?q=`, `edge.controller.ts` `contextSearch`):
// the controller's guard is the plain session guard, so a member session is
// accepted with no `agentInstanceId`, and the hits are already filtered to
// what this viewer may see (the admission gate applies).

/** One hit, as `RoomStatePort.search` shapes it (`FrameSearchHit`). */
export interface RoomSearchHit {
  seq: number;
  type: string;
  by: string;
  snippet: string;
  occurredAt: string;
}

export async function searchRoom(slug: string, incident: string, q: string): Promise<RoomSearchHit[]> {
  const r = await fetchJson<{ hits?: RoomSearchHit[] }>(
    `${incidentPath(slug, incident)}/edge/context/search?q=${encodeURIComponent(q)}`,
  );
  return r.hits ?? [];
}

// --- the roster's Sources group (feature 20260921-101054, research R16) ----

export interface RoomSourceAttachment {
  seq: number;
  kind: string;
  ref: Record<string, string>;
  label: string;
  stale?: boolean;
}

/** `GET …/context/sources`: what the room is scoped to, in one read — the live
 * attachments, how many organization-memory entries are in play, the
 * connected telemetry integrations and the mapped repositories, plus the
 * listening flag as the server folds it. */
export interface RoomSources {
  attachments: RoomSourceAttachment[];
  memoryInPlay: number;
  integrations: Array<{ source: string; connection: string; label: string }>;
  repos: Array<{ owner: string; repo: string; service?: string; status?: string }>;
  listening: boolean;
}

export async function getRoomSources(slug: string, incident: string): Promise<RoomSources> {
  const r = await fetchJson<Partial<RoomSources>>(`${incidentPath(slug, incident)}/context/sources`);
  return {
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    memoryInPlay: typeof r.memoryInPlay === 'number' && Number.isFinite(r.memoryInPlay) ? r.memoryInPlay : 0,
    integrations: Array.isArray(r.integrations) ? r.integrations : [],
    repos: Array.isArray(r.repos) ? r.repos : [],
    listening: r.listening !== false,
  };
}

// --- shared artifacts (feature 025) ----------------------------------------

export type SafeRenderMode = 'sandboxed-iframe' | 'inline' | 'text' | 'download';

/** A shared artifact as returned by the list endpoint (attributed by name). */
export interface SharedArtifact {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: SafeRenderMode;
  sharer: { displayName: string; initials: string; kind: ParticipantKind };
  sharedAt: string;
  /** Server-derived open path (relative to /o/:slug/...). */
  openUrl: string;
}

/** List shared artifacts; `humanActorId` narrows to one participant's window. */
export async function listArtifacts(
  slug: string,
  incident: string,
  humanActorId?: string,
): Promise<SharedArtifact[]> {
  const q = humanActorId ? `?humanActorId=${encodeURIComponent(humanActorId)}` : '';
  const r = await fetchJson<{ artifacts?: SharedArtifact[] }>(
    `${incidentPath(slug, incident)}/artifacts${q}`,
  );
  return r.artifacts ?? [];
}

/**
 * Fetch an artifact's bytes for the sandboxed viewer. The open endpoint is
 * behind the native session (bearer) guard, so we fetch WITH the auth header and
 * hand the viewer a Blob — which it renders behind a locked-down sandbox. The
 * server still serves the deny-all CSP + nosniff headers (the defense the
 * integration test asserts); the Blob path is how the bearer-authenticated web
 * embeds it without a cookie. `openUrl` is a server-derived path.
 */
export async function fetchArtifactBlob(openUrl: string): Promise<Blob> {
  // The second of the lib's three network sites (transport-seam §1): a host
  // transport gets the same GET and answers with a `Response` whose `blob()`
  // is the bytes — Edge's daemon returns them base64 and the panel's
  // transport rebuilds the body.
  const url = `${apiBase()}${openUrl}`;
  const init = { method: 'GET', headers: authHeaders() };
  const transport = warRoomHost().transport;
  const res = await withGetRetry(init.method, () => (transport ? transport.request(url, init) : fetch(url, init)));
  if (!res.ok) throw new Error(await parseError(res));
  return res.blob();
}

// --- live widget data (feature 005) ----------------------------------------

export interface WidgetLiveData {
  status?: string;
  data?: Record<string, unknown> | null;
  error?: { message?: string };
}

export async function getWidgetData(
  slug: string,
  incident: string,
  widgetId: string,
): Promise<WidgetLiveData> {
  return fetchJson(`${incidentPath(slug, incident)}/widgets/${encodeURIComponent(widgetId)}/data`);
}

/** Feature 20260904-130050: one widget's result inside the batched response. */
export interface WidgetDataResult {
  widgetId: string;
  type?: string;
  status: 'rendered' | 'no-data' | 'failed';
  data?: Record<string, unknown> | null;
  error?: { kind?: string; message?: string };
  provenance?: Record<string, unknown>;
  window?: { from: string; to: string };
  fetchedAt?: string;
}
export interface WidgetsDataResponse {
  window: { from: string; to: string; label: string };
  fetchedAt: string;
  widgets: Record<string, WidgetDataResult>;
}
export type TimeWindowRequest = { lookback: string } | { from: string; to: string };

/** Feature 20260904-130050: every query-backed widget in ONE call per refresh cycle. */
export async function getWidgetsData(
  slug: string,
  incident: string,
  widgetIds: string[],
  window?: TimeWindowRequest,
  /** 20260921-102919: per-widget windows (a brush's zoom); keys ⊆ widgetIds. */
  windows?: Record<string, TimeWindowRequest>,
): Promise<WidgetsDataResponse> {
  const perWidget = windows && Object.keys(windows).length ? { windows } : {};
  return fetchJson(`${incidentPath(slug, incident)}/widgets/data`, {
    method: 'POST',
    body: { widgetIds, ...(window ? { window } : {}), ...perWidget },
  });
}

/**
 * Feature 20260921-092354 (contracts/widget-detail-api.md): a widget's recorded
 * build inputs and first render, folded server-side from its `agent.widget.*`
 * events. A pure read: never builds, renders or queries a source. The type is a
 * browser-side mirror of `WidgetDetailSchema` in `@landfall/contracts` (this lib
 * cannot import that package, see `package.json` `landfall.why`).
 */
export interface WidgetDetail {
  widgetId: string;
  type: string;
  title: string;
  rationale?: string;
  query?: {
    source: string;
    operation: string;
    resource: string;
    params?: Record<string, unknown>;
    connection?: string;
    account?: string;
    window?: { lookback: string } | { from: string; to: string };
    groupBy?: string;
  };
  window?: { lookback: string } | { from: string; to: string };
  moduleId?: string;
  sha256?: string;
  executor: { kind: string };
  seqs: { requested?: number; validated?: number; executed?: number; failed?: number };
  requestedAt?: string;
  validatedAt?: string;
  executedAt?: string;
  firstRender?: { status: string; fetchedAt?: string; window?: { from: string; to: string }; provenance?: Record<string, unknown> };
  failure?: { stage: string; error: string };
}

export async function getWidgetDetail(slug: string, incident: string, widgetId: string): Promise<WidgetDetail> {
  return fetchJson(`${incidentPath(slug, incident)}/widgets/${encodeURIComponent(widgetId)}/detail`);
}

// --- remediation executor (feature 007) ------------------------------------

/**
 * #1034: approve and execute are two distinct backend calls/events
 * (remediation.approved, then separately remediation.executing/.executed) —
 * kept as two distinct client actions too, rather than a single function that
 * fires both, so "Approve" and "Run (dry-run)" can be two real, separately
 * clickable steps in the UI instead of one click doing both atomically.
 */

// 20260903-223324: approveRemediation / executeRemediation are gone — Landfall
// never approves or runs a remediation (constitution v2.0.0, Principle V).

// --- the post-incident record (feature 008; Landfall Edge US7) -------------

/**
 * ⚠️ THIS USED TO BE A HAND-MAINTAINED PARTIAL MIRROR OF THE SERVER'S SHAPE,
 * AND THE MIRROR HAD ALREADY LOST TWICE (Landfall Edge T189).
 *
 * It declared nine of the projection's fields and omitted `timeline`,
 * `artifacts` (feature 113) and `onCall` (feature 028) — **two shipped sections
 * were projected server-side and never rendered**, because widening the record
 * and widening its copy are two edits and only one of them is enforced by a
 * compiler. Extending the draft does NOT make the record visible, so the class
 * of bug is structural rather than an oversight anybody could avoid by being
 * careful.
 *
 * It is now the SERVER'S OWN DECLARATION, imported from the lib that produces
 * it. A new section on `PostmortemDraft` is visible here the moment it lands,
 * and a renderer that has not been taught about it is a missing branch rather
 * than a silently absent one.
 *
 * ⚠️ `import type`, DELIBERATELY. `@landfall/scribe` is pure TypeScript, but its
 * transitive imports are not all browser-safe (`@landfall/artifacts` reaches
 * `node:crypto` for content addressing). A type-only import is erased at
 * compile time and pulls no runtime module into the bundle.
 */
export type { PostIncidentRecord, RecordRedactionNote } from '@landfall/scribe';

/** The record as this client consumes it. Kept as a NAME rather than replaced
 * outright, because every existing `Postmortem`-typed call site in `apps/web`
 * and in the Electron panel still resolves to exactly the same symbol. */
export type Postmortem = PostIncidentRecord;

export async function getPostmortem(slug: string, incident: string): Promise<Postmortem> {
  return fetchJson(`${incidentPath(slug, incident)}/postmortem`);
}

/** Snapshot the current draft (appends `scribe.postmortem.drafted`). */
export async function savePostmortem(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/postmortem`, { method: 'POST' });
}

/**
 * Export the record to a file and share it into the room (Landfall Edge T190).
 *
 * The response is an ordinary shared-artifact result because that is what the
 * export IS — FR-049 requires it to ride feature 025's `upload_artifact` path
 * rather than a bespoke download, so the file lands in the room's artifact list
 * with the platform's existing size/type/sharing rules on it.
 */
export async function exportPostmortem(
  slug: string,
  incident: string,
): Promise<{ artifactId: string; filename: string; size: number }> {
  return fetchJson(`${incidentPath(slug, incident)}/postmortem/export`, { method: 'POST' });
}
