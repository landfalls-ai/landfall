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
 * Create an incident directly through the API and open it with a title, the
 * way a web declaration does (`incident.opened` at seq 0). No LocalStack, no
 * trigger, no Beacon: the room exists in well under a second, which is what a
 * collaboration run needs. `--scenario` is the alternative (see index.ts).
 */
export async function createIncident(owner: Investigator, orgSlug: string, title: string): Promise<string> {
  const created = await api(`/o/${orgSlug}/incidents`, { method: 'POST', token: owner.accessToken });
  if (!created.ok) throw new Error(`incident creation failed: ${created.status} ${await created.text()}`);
  const view = (await created.json()) as { id: string };

  // Optimistic concurrency: `expectedSeq` is the next seq. A fresh timeline
  // starts at 0; if something already landed (a reactor, say), re-read and retry once.
  const open = async (expectedSeq: number) =>
    api(`/o/${orgSlug}/incidents/${view.id}/events`, {
      method: 'POST',
      token: owner.accessToken,
      body: { type: 'incident.opened', expectedSeq, payload: { title, severity: 'sev2', source: 'collab-harness' } },
    });
  let res = await open(0);
  if (res.status === 409) {
    const head = (await readTimeline(owner.accessToken, orgSlug, view.id)).reduce((m, e) => Math.max(m, e.seq ?? -1), -1);
    res = await open(head + 1);
  }
  if (!res.ok) throw new Error(`could not append incident.opened: ${res.status} ${await res.text()}`);
  return view.id;
}

/** Confirm an existing incident is readable by the owner (for `--incident`). */
export async function assertIncidentExists(owner: Investigator, orgSlug: string, incidentId: string): Promise<string> {
  const events = await readTimeline(owner.accessToken, orgSlug, incidentId);
  const opened = events.find((e) => e.type === 'incident.opened');
  return String(opened?.payload?.['title'] ?? '');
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

export type { TimelineEvent };
