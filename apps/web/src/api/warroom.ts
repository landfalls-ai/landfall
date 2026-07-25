// War-room data plane: diagnosis runs, edge presence/activity, live widget
// data, the approval-gated remediation executor, and the postmortem draft.
import { fetchJson, fetchVoid, incidentPath } from './client';

// --- diagnosis ------------------------------------------------------------

/** Kick off the server-side Diagnosis Agent run. */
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

/** The agent "magic link": a single-use join ticket + copyable instructions (021). */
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

/** Approve a remediation proposal (bound to the proposal version), then
 * execute it at-most-once through the gated write adapter (dry-run). */
export async function approveAndExecuteRemediation(
  slug: string,
  incident: string,
  remediationId: string,
  version: string,
): Promise<void> {
  const base = `${incidentPath(slug, incident)}/remediation/proposals/${encodeURIComponent(remediationId)}`;
  await fetchVoid(`${base}/approve`, { method: 'POST', body: { version } });
  await fetchVoid(`${base}/execute`, { method: 'POST' });
}

// --- postmortem draft (feature 008) -----------------------------------------

export interface Postmortem {
  summary: string;
  rootCause?: { statement: string; confidence?: number };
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
}

export async function getPostmortem(slug: string, incident: string): Promise<Postmortem> {
  return fetchJson(`${incidentPath(slug, incident)}/postmortem`);
}

/** Snapshot the current draft (appends `scribe.postmortem.drafted`). */
export async function savePostmortem(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/postmortem`, { method: 'POST' });
}
