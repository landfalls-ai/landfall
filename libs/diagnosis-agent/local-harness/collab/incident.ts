// collab/incident.ts — the war room the fleet meets in, and the admission gate
// that decides what crosses between its agents.
import { api } from '../bootstrap';
import type { GateStatus, Investigator } from './types';

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
  staged?: boolean;
}

export async function readTimeline(token: string, orgSlug: string, incidentId: string): Promise<TimelineEvent[]> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, { token });
  if (!res.ok) throw new Error(`timeline read failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as TimelineEvent[];
}

/**
 * Declare an incident directly through the API, the way the web's Declare
 * dialog does: one `POST /o/:slug/incidents` with a title and a severity,
 * which the server records on the incident's own `incident.opened` at seq 0
 * together with who declared it (the owner). No LocalStack, no trigger, no
 * Beacon: the room exists in well under a second, which is what a
 * collaboration run needs. `--scenario` is the alternative (see index.ts).
 *
 * 2026-09-28 (room copy and declare): this used to create an untitled
 * incident and then append a second `incident.opened` carrying the title.
 * The create route takes the title itself now, and the room shows only the
 * seq-0 row as the declaration, so a harness room reads like a real one.
 */
export async function createIncident(owner: Investigator, orgSlug: string, title: string): Promise<string> {
  const created = await api(`/o/${orgSlug}/incidents`, {
    method: 'POST',
    token: owner.accessToken,
    body: { title, severity: 'sev2' },
  });
  if (!created.ok) throw new Error(`incident creation failed: ${created.status} ${await created.text()}`);
  const view = (await created.json()) as { id: string };
  return view.id;
}

/** Confirm an existing incident is readable by the owner (for `--incident`). */
export async function assertIncidentExists(owner: Investigator, orgSlug: string, incidentId: string): Promise<string> {
  return incidentTitle(owner, orgSlug, incidentId);
}

/** The room's title as a joining agent sees it. A web-declared room carries it on
 * `incident.opened`'s payload; a room a trigger or the demo sandbox opened carries
 * it on the incident record only (seen 2026-10-19: an empty title here made
 * `join-brief` fail the anti-vacuity guard on every such room), so the listing
 * is the fallback. Throws when the room is not readable at all. */
export async function incidentTitle(owner: Investigator, orgSlug: string, incidentId: string): Promise<string> {
  const events = await readTimeline(owner.accessToken, orgSlug, incidentId);
  const opened = events.find((e) => e.type === 'incident.opened');
  const fromEvent = String(opened?.payload?.['title'] ?? '');
  if (fromEvent) return fromEvent;
  const listed = await api(`/o/${orgSlug}/incidents?limit=200`, { token: owner.accessToken });
  if (!listed.ok) return '';
  const body = (await listed.json()) as { items?: Array<{ id: string; title?: string }> } | Array<{ id: string; title?: string }>;
  const items = Array.isArray(body) ? body : body.items ?? [];
  return String(items.find((i) => i.id === incidentId)?.title ?? '');
}

/**
 * The effective admission gate for the org. The product-level kill switch
 * (`ADMISSION_GATE_ENABLED` in core-api's environment) cannot be changed from
 * here; the org-level mode can, and this is the harness's own organization, so
 * a mode that is not `on` is switched on for the run (recorded in the report).
 */
export async function ensureAdmissionGate(owner: Investigator, orgSlug: string, log: (l: string) => void): Promise<GateStatus> {
  const read = async () => {
    const res = await api(`/o/${orgSlug}/admission-policy`, { token: owner.accessToken });
    if (!res.ok) throw new Error(`admission-policy read failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as { mode: string; productEnabled: boolean };
  };
  let policy = await read();
  let switchedOn = false;
  if (policy.productEnabled && policy.mode !== 'on') {
    const patch = await api(`/o/${orgSlug}/admission-policy`, { method: 'PATCH', token: owner.accessToken, body: { mode: 'on' } });
    if (patch.ok) {
      switchedOn = true;
      policy = await read();
      log(`admission gate: org mode was "${policy.mode}" — switched to "on" for this run`);
    } else {
      log(`admission gate: could not switch org mode to "on" (${patch.status}); running with mode "${policy.mode}"`);
    }
  }
  const enforcing = policy.productEnabled && policy.mode === 'on';
  if (!enforcing) {
    log(
      `WARNING: the admission gate is NOT enforcing (productEnabled=${policy.productEnabled}, mode=${policy.mode}). ` +
        'Findings shared by one agent reach every other agent immediately, so the held-then-admitted plays are skipped. ' +
        'Set ADMISSION_GATE_ENABLED=true in core-api\'s environment to exercise them.',
    );
  } else {
    log('admission gate: enforcing (agent findings are staged until a human admits or corroborates them)');
  }
  return { mode: policy.mode, productEnabled: policy.productEnabled, enforcing, switchedOn };
}

/** The claims projection (staging area + admitted set), as the owner sees it. */
export async function readClaims(token: string, orgSlug: string, incidentId: string) {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/claims`, { token });
  if (!res.ok) throw new Error(`claims read failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as {
    claims: Array<{ seq: number; state: string; claimClass?: string; provenance?: Array<{ sourceType?: string; sourceSeq?: number }> }>;
    admittedSeqs: number[];
    pendingStagedCount: number;
    gateEnabled: boolean;
    mode?: string;
  };
}

/** Admin path: admit a waiting item directly, with the required reason. */
export async function adminAdmit(admin: Investigator, orgSlug: string, incidentId: string, claimSeq: number, reason: string): Promise<void> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/claims/${claimSeq}/admit`, {
    method: 'POST',
    token: admin.accessToken,
    body: { reason },
  });
  if (!res.ok) throw new Error(`admin admit of claim ${claimSeq} failed: ${res.status} ${await res.text()}`);
}

/** Member path: a DIFFERENT human corroborates; for an observation the bar is
 * one corroborator with a human in the chain, and the author's own vote never counts. */
export async function corroborate(member: Investigator, orgSlug: string, incidentId: string, claimSeq: number, reason: string): Promise<void> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/claims/${claimSeq}/position`, {
    method: 'POST',
    token: member.accessToken,
    body: { position: 'corroborate', reason },
  });
  if (!res.ok) throw new Error(`corroborate of claim ${claimSeq} by ${member.name} failed: ${res.status} ${await res.text()}`);
}

export async function readPresence(token: string, orgSlug: string, incidentId: string) {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/edge/presence`, { token });
  if (!res.ok) throw new Error(`presence read failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as {
    participants: Array<{ humanActorId: string; agentInstanceId: string; edgeAgentLabel?: string; displayName?: string; kind: string; status: string }>;
  };
}

/** An incident-scoped EDGE session for this investigator, minted and redeemed
 * the way an agent's share link is. What an agent COULD do over HTTP with its
 * own credential, whether or not a tool exposes it. */
export async function mintEdgeSession(investigator: Investigator, orgSlug: string, incidentId: string): Promise<string> {
  const mint = await api(`/o/${orgSlug}/incidents/${incidentId}/edge/share-link`, { method: 'POST', token: investigator.accessToken });
  if (!mint.ok) throw new Error(`share-link mint failed: ${mint.status} ${await mint.text()}`);
  const code = ((await mint.json()) as { shareUrl: string }).shareUrl.split('/j/')[1];
  const redeemed = await api(`/j/${code}/redeem`, { method: 'POST', body: {} });
  if (!redeemed.ok) throw new Error(`redeem failed: ${redeemed.status} ${await redeemed.text()}`);
  return ((await redeemed.json()) as { token: string }).token;
}

/** The artifact bytes as text, through the same member-guarded open route the
 * web viewer uses. */
export async function openArtifact(token: string, orgSlug: string, incidentId: string, artifactId: string): Promise<{ status: number; text: string }> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/artifacts/${artifactId}/open`, { token });
  return { status: res.status, text: await res.text() };
}

/** Voice as built: consent-gated recording plus a transcript stream that stands
 * in for the (mocked) speech engine. Returns the seqs of the final segments. */
export async function speakIntoVoiceRoom(
  owner: Investigator,
  orgSlug: string,
  incidentId: string,
  utterances: Array<{ speaker: string; text: string }>,
): Promise<{ finalsAppended: number; summary: unknown }> {
  const base = `/o/${orgSlug}/incidents/${incidentId}/voice`;
  const start = await api(`${base}/recording/start`, { method: 'POST', token: owner.accessToken, body: { consent: true } });
  if (!start.ok) throw new Error(`voice recording/start failed: ${start.status} ${await start.text()}`);
  const open = await api(`${base}/stream/open`, { method: 'POST', token: owner.accessToken });
  if (!open.ok) throw new Error(`voice stream/open failed: ${open.status} ${await open.text()}`);
  const { sessionId } = (await open.json()) as { sessionId: string };
  let t = 0;
  let finalsAppended = 0;
  for (const [i, u] of utterances.entries()) {
    const words = u.text.split(' ');
    await api(`${base}/stream/${sessionId}/chunk`, {
      method: 'POST',
      token: owner.accessToken,
      body: { utteranceId: `u${i}`, revision: 1, speaker: u.speaker, startMs: t, endMs: t + 900, text: words.slice(0, 3).join(' '), isFinal: false, lang: 'en' },
    });
    const fin = await api(`${base}/stream/${sessionId}/chunk`, {
      method: 'POST',
      token: owner.accessToken,
      body: { utteranceId: `u${i}`, revision: 9, speaker: u.speaker, startMs: t, endMs: t + words.length * 300, text: u.text, isFinal: true, lang: 'en', confidence: 0.9 },
    });
    if (fin.ok) finalsAppended += ((await fin.json()) as { appended?: number }).appended ?? 0;
    t += words.length * 300 + 500;
  }
  await api(`${base}/stream/${sessionId}/close`, { method: 'POST', token: owner.accessToken, body: { pendingChunks: [] } });
  const summary = await api(`${base}/summary`, { token: owner.accessToken });
  await api(`${base}/recording/stop`, { method: 'POST', token: owner.accessToken });
  return { finalsAppended, summary: summary.ok ? await summary.json() : null };
}

// ---- persona plays (plays-personas.ts) --------------------------------------
//
// These return the status instead of throwing: a persona play asserts WHICH
// refusal the product gave, so a non-2xx is data here, not an error.

export interface HttpResult {
  status: number;
  text: string;
  /** The body parsed as JSON; null when it is not JSON. */
  json: unknown;
}

/** One request, never throwing on a status. */
export async function http(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<HttpResult> {
  const res = await api(path, { method: init.method ?? 'GET', ...(init.token ? { token: init.token } : {}), ...(init.body !== undefined ? { body: init.body } : {}) });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON: the text is what there is */
  }
  return { status: res.status, text, json };
}

/** `POST /o/:slug/incidents/:id/events` as `token`, with a fresh `expectedSeq`
 * read through the SAME token and a retry on a seq race (409), because Beacon
 * and the agents write to the room while a play runs. Any other status comes
 * back as it is: 403 is an answer, not an error. */
export async function postEvent(
  token: string,
  orgSlug: string,
  incidentId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<HttpResult & { seq?: number }> {
  let last: HttpResult = { status: 0, text: 'no attempt', json: null };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const read = await http(`/o/${orgSlug}/incidents/${incidentId}/events`, { token });
    // A token that cannot read the timeline cannot name a seq; post with 0 and let the product answer.
    const rows = Array.isArray(read.json) ? (read.json as TimelineEvent[]) : [];
    const expectedSeq = rows.reduce((max, e) => Math.max(max, e.seq ?? -1), -1) + 1;
    last = await http(`/o/${orgSlug}/incidents/${incidentId}/events`, { method: 'POST', token, body: { type, expectedSeq, payload } });
    if (last.status !== 409) break;
  }
  const seq = (last.json as { seq?: unknown } | null)?.seq;
  return { ...last, ...(typeof seq === 'number' ? { seq } : {}) };
}

/** `GET /o/:slug/governance-settings` (owner/admin only). */
export async function readGovernanceSettings(admin: Investigator, orgSlug: string): Promise<{ status: number; adminAdmitEnabled: boolean | null }> {
  const res = await http(`/o/${orgSlug}/governance-settings`, { token: admin.accessToken });
  const enabled = (res.json as { adminAdmitEnabled?: unknown } | null)?.adminAdmitEnabled;
  return { status: res.status, adminAdmitEnabled: typeof enabled === 'boolean' ? enabled : null };
}

/** `PATCH /o/:slug/governance-settings { adminAdmitEnabled }`; true when the
 * product accepted it AND a read-back shows the value. */
export async function setAdminAdmitEnabled(admin: Investigator, orgSlug: string, enabled: boolean): Promise<boolean> {
  const patched = await http(`/o/${orgSlug}/governance-settings`, { method: 'PATCH', token: admin.accessToken, body: { adminAdmitEnabled: enabled } });
  if (patched.status < 200 || patched.status >= 300) return false;
  return (await readGovernanceSettings(admin, orgSlug)).adminAdmitEnabled === enabled;
}

/** The dedicated direct-admit route, answering with whatever status it gives. */
export function tryAdminAdmit(who: Investigator, orgSlug: string, incidentId: string, claimSeq: number, reason: string): Promise<HttpResult> {
  return http(`/o/${orgSlug}/incidents/${incidentId}/claims/${claimSeq}/admit`, { method: 'POST', token: who.accessToken, body: { reason } });
}

/** The older override route, which carries only the class-level `member`
 * requirement and so depends on the service's own admin check. */
export function tryOverrideAdmit(who: Investigator, orgSlug: string, incidentId: string, claimSeq: number, reason: string): Promise<HttpResult> {
  return http(`/o/${orgSlug}/incidents/${incidentId}/claims/${claimSeq}/override`, {
    method: 'POST',
    token: who.accessToken,
    body: { decision: 'admit', reason },
  });
}

/** The handoff brief ("known / tried / pending") as the room audience reads it. */
export function readCatchUp(token: string, orgSlug: string, incidentId: string): Promise<HttpResult> {
  return http(`/o/${orgSlug}/incidents/${incidentId}/oncall/catch-up`, { token });
}

/** A page of the organization's audit log, newest first (owner/admin only). */
export function readAuditPage(token: string, orgSlug: string, limit = 200): Promise<HttpResult> {
  return http(`/o/${orgSlug}/audit?limit=${limit}&routine=hide`, { token });
}

/** `POST /me/api-keys`: the full key is in this response and nowhere else. */
export async function createApiKey(owner: Investigator, orgSlug: string, name: string): Promise<{ status: number; id?: string; key?: string; text: string }> {
  const res = await http('/me/api-keys', { method: 'POST', token: owner.accessToken, body: { orgSlug, name } });
  const body = res.json as { id?: unknown; key?: unknown } | null;
  return {
    status: res.status,
    ...(typeof body?.id === 'string' ? { id: body.id } : {}),
    ...(typeof body?.key === 'string' ? { key: body.key } : {}),
    text: res.text,
  };
}

/** `DELETE /me/api-keys/:id?orgSlug=` (204). */
export function revokeApiKey(owner: Investigator, orgSlug: string, id: string): Promise<HttpResult> {
  return http(`/me/api-keys/${encodeURIComponent(id)}?orgSlug=${encodeURIComponent(orgSlug)}`, { method: 'DELETE', token: owner.accessToken });
}

export type { TimelineEvent };
