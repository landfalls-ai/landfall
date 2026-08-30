// War-room data plane: diagnosis runs, edge presence/activity, live widget
// data, the approval-gated remediation executor, and the postmortem draft.
import { API_BASE, authHeaders, fetchJson, fetchVoid, incidentPath, parseError } from './client';

// --- diagnosis ------------------------------------------------------------

/** Kick off the server-side run of Beacon, the diagnosis agent. */
export async function startDiagnosis(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/diagnose`, { method: 'POST' });
}

// --- edge presence + activity (feature 006) --------------------------------

/** feature 024: a participant is shown by displayName + initials (never the raw
 * humanActorId). `kind` distinguishes members / guests / agents for badging. */
export type ParticipantKind = 'member' | 'guest' | 'agent';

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
  const res = await fetch(`${API_BASE}${openUrl}`, { headers: authHeaders() });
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

// --- remediation executor (feature 007) ------------------------------------

/**
 * #1034: approve and execute are two distinct backend calls/events
 * (remediation.approved, then separately remediation.executing/.executed) —
 * kept as two distinct client actions too, rather than a single function that
 * fires both, so "Approve" and "Run (dry-run)" can be two real, separately
 * clickable steps in the UI instead of one click doing both atomically.
 */

/** Approve a remediation proposal, bound to the proposal version. Does not execute it. */
export async function approveRemediation(
  slug: string,
  incident: string,
  remediationId: string,
  version: string,
): Promise<void> {
  const base = `${incidentPath(slug, incident)}/remediation/proposals/${encodeURIComponent(remediationId)}`;
  await fetchVoid(`${base}/approve`, { method: 'POST', body: { version } });
}

/** Execute an already-approved remediation proposal, at-most-once, through the
 * gated write adapter (dry-run). */
export async function executeRemediation(
  slug: string,
  incident: string,
  remediationId: string,
): Promise<void> {
  const base = `${incidentPath(slug, incident)}/remediation/proposals/${encodeURIComponent(remediationId)}`;
  await fetchVoid(`${base}/execute`, { method: 'POST' });
}

// --- postmortem draft (feature 008) -----------------------------------------

export interface Postmortem {
  summary: string;
  rootCause?: { statement: string; confidence?: number; unsupported?: boolean; evidenceDenied?: string[] };
  participants: Array<{
    humanActorId: string;
    edgeAgentLabel?: string;
    displayName?: string;
    kind?: ParticipantKind;
    contributions: number;
    items: string[];
  }>;
  remediations: Array<{
    remediationId: string;
    description?: string;
    status: string;
    approvedBy?: string;
    executor?: string;
    simulated?: boolean;
  }>;
  widgets: Array<{ widgetId: string; title: string; status: string }>;
  voice?: {
    segmentCount: number;
    totalTalkMs: number;
    languages: string[];
    speakers: Array<{ speaker: string; utterances: number; talkMs: number }>;
    digest: string[];
  };
  /** Feature 029: every flagged/down-voted context item — what it was, who posted
   * it, the vote outcome, its final state, and the rejection reason. */
  wrongContext?: {
    entries: Array<{
      targetSeq: number;
      what: string;
      postedBy: string;
      outcome: 'quarantined' | 'restored' | 'contested';
      voteOutcome: string;
      rejectionReason: string;
      contested: boolean;
    }>;
    note?: string;
  };
  /** Feature 034: claims that were CONSIDERED and never admitted to the shared
   * context, plus a count of author-withdrawn ones (content withheld, FR-034).
   * Segregated on purpose — this is unvetted material by construction and must
   * never be rendered as a finding. Never fed to any agent (FR-036). */
  consideredNotAdmitted?: {
    entries: Array<{
      claimSeq: number;
      statement: string;
      /** A display name — never a raw id. */
      authoredBy: string;
      class: 'observation' | 'correlation' | 'causal' | 'directive';
      finalLevel: 'unsupported' | 'asserted' | 'corroborated' | 'reproduced';
      finalShortfall?: { text: string; missing: Record<string, unknown> };
    }>;
    withdrawnCount: number;
    note?: string;
  };
}

export async function getPostmortem(slug: string, incident: string): Promise<Postmortem> {
  return fetchJson(`${incidentPath(slug, incident)}/postmortem`);
}

/** Snapshot the current draft (appends `scribe.postmortem.drafted`). */
export async function savePostmortem(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/postmortem`, { method: 'POST' });
}
