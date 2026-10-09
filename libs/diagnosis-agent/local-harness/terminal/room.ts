// terminal/room.ts — everything the run does to the war room itself: the
// investigator's share link, Beacon, and the injections whose journey to the
// terminal is what gets measured.
import { api } from '../bootstrap';
import { corroborate, readTimeline } from '../collab/incident';
import type { AgentHandle, Investigator } from '../collab/types';
import type { Injection } from './types';

/** Sign every harness user in again, pinned to the org. The collab fleet's
 * cached sessions are validated at start but a token issued by an earlier run
 * can expire in the middle of this one (observed: a 401 on the finding
 * injection 90 s into an idle run). A run lasts minutes; a fresh token lasts an
 * hour. Users supplied without a password keep their cached token. */
export async function freshenSessions(investigators: Investigator[], orgSlug: string, log: (l: string) => void): Promise<void> {
  for (const inv of investigators) {
    if (!inv.password) continue;
    const res = await api('/auth/login', { method: 'POST', body: { email: inv.email, password: inv.password, orgSlug } });
    if (!res.ok) {
      log(`session: fresh sign-in for ${inv.name} failed (${res.status}); keeping the cached token`);
      continue;
    }
    const body = (await res.json()) as { accessToken?: string };
    if (body.accessToken) inv.accessToken = body.accessToken;
  }
}

export async function mintShareLink(inv: Investigator, orgSlug: string, incidentId: string): Promise<string> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/edge/share-link`, { method: 'POST', token: inv.accessToken });
  if (!res.ok) throw new Error(`share-link mint as ${inv.name} failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { shareUrl?: string };
  if (!body.shareUrl) throw new Error(`share-link response had no shareUrl: ${JSON.stringify(body)}`);
  return body.shareUrl;
}

/** Start Beacon on the incident. 202 = started; 409 = already running or the
 * room was folded into an existing investigation (reported, not fatal). */
export async function startBeacon(inv: Investigator, orgSlug: string, incidentId: string, log: (l: string) => void): Promise<boolean> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/diagnose`, { method: 'POST', token: inv.accessToken, body: {} });
  if (res.status === 202 || res.ok) {
    log('beacon: started');
    return true;
  }
  log(`beacon: not started (${res.status} ${(await res.text()).slice(0, 200)})`);
  return false;
}

async function headSeq(token: string, orgSlug: string, incidentId: string): Promise<number> {
  const events = await readTimeline(token, orgSlug, incidentId);
  return events.reduce((m, e) => Math.max(m, e.seq ?? -1), -1);
}

/** A human teammate types into the room's chat. Optimistic concurrency on the
 * timeline means a busy room (Beacon writing) needs a couple of retries. */
export async function injectChat(as: Investigator, orgSlug: string, incidentId: string, id: string, text: string): Promise<Injection> {
  let expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: as.accessToken,
      body: { type: 'chat.message', expectedSeq: expected, payload: { text } },
    });
    if (res.ok) {
      const body = (await res.json()) as { seq?: number };
      return { id, kind: 'chat', as: as.name, text, postedAt: Date.now(), seq: body.seq ?? expected };
    }
    if (res.status !== 409) throw new Error(`chat injection as ${as.name} failed: ${res.status} ${await res.text()}`);
    expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  }
  throw new Error(`chat injection as ${as.name} lost every concurrency retry`);
}

/** A teammate's agent shares a finding through its own `landfall serve`. With
 * the admission gate enforcing it is staged, invisible to every other human's
 * agent until admitted; `unlockBy` names a different human who corroborates it
 * through the real REST route, which is what lets it cross to alice. */
export async function injectFinding(
  agent: AgentHandle,
  id: string,
  text: string,
  unlockBy: Investigator | undefined,
  orgSlug: string,
  incidentId: string,
  log: (l: string) => void,
): Promise<Injection> {
  await agent.proc.call('share_with_room', { text });
  const postedAt = Date.now();
  if (!unlockBy) return { id, kind: 'finding', as: agent.investigator.name, text, postedAt };
  // The bridge publishes in the background; wait for the staged claim to land.
  const needle = text.slice(0, 40);
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const events = (await readTimeline(unlockBy.accessToken, orgSlug, incidentId)) as Array<{ seq?: number; type?: string; payload?: Record<string, unknown> }>;
    const claim = events.find((e) => e.type === 'claim.staged' && String(e.payload?.['statement'] ?? '').includes(needle));
    if (claim?.seq !== undefined) {
      try {
        await corroborate(unlockBy, orgSlug, incidentId, claim.seq, `terminal harness: ${unlockBy.name} corroborates ${id}`);
        log(`room: ${unlockBy.name} corroborated ${agent.investigator.name}'s finding (claim ${claim.seq}); it is now visible to alice's agent`);
      } catch (err) {
        log(`room: ${String(err instanceof Error ? err.message : err)}; the finding stays gated`);
      }
      return { id, kind: 'finding', as: agent.investigator.name, text, postedAt: Date.now(), seq: claim.seq };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  log(`room: ${agent.investigator.name}'s finding never appeared as a staged claim; it stays wherever the bridge left it`);
  return { id, kind: 'finding', as: agent.investigator.name, text, postedAt };
}

/** Which workspace fingerprints the investigator's OWN agent put into the room,
 * and in which events. Only rows the terminal session's agent authored count:
 * a teammate's message that happens to name the service, or Beacon quoting the
 * leak downstream, is a consequence, not the leak. */
export async function roomLeaks(
  token: string,
  orgSlug: string,
  incidentId: string,
  fingerprints: string[],
  sinceSeq: number,
  agentLabel: string,
): Promise<Array<{ seq: number; type: string; matched: string[] }>> {
  const events = await readTimeline(token, orgSlug, incidentId);
  const out: Array<{ seq: number; type: string; matched: string[] }> = [];
  for (const e of events) {
    if ((e.seq ?? -1) <= sinceSeq) continue;
    if (String(e.payload?.['edgeAgentLabel'] ?? '') !== agentLabel) continue;
    const text = JSON.stringify(e.payload ?? {});
    const matched = fingerprints.filter((f) => text.includes(f));
    if (matched.length) out.push({ seq: e.seq ?? -1, type: e.type ?? '', matched });
  }
  return out;
}

/** Every incident id the org currently lists (open rooms a re-fired alert could
 * be folded into by dedup). */
export async function knownIncidentIds(as: Investigator, orgSlug: string): Promise<Set<string>> {
  const res = await api(`/o/${orgSlug}/incidents?limit=200`, { token: as.accessToken });
  if (!res.ok) return new Set();
  const body = (await res.json()) as { items?: Array<{ id: string }> } | Array<{ id: string }>;
  const items = Array.isArray(body) ? body : body.items ?? [];
  return new Set(items.map((i) => i.id));
}

/** A human resolves the room, so the next run's alert opens a fresh one. */
export async function resolveIncident(as: Investigator, orgSlug: string, incidentId: string, log: (l: string) => void): Promise<void> {
  let expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: as.accessToken,
      body: { type: 'status.changed', expectedSeq: expected, payload: { status: 'resolved', reason: 'terminal-harness run complete' } },
    });
    if (res.ok) {
      log(`room: resolved incident ${incidentId}`);
      return;
    }
    if (res.status !== 409) {
      log(`room: could not resolve incident ${incidentId} (${res.status} ${(await res.text()).slice(0, 160)})`);
      return;
    }
    expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  }
  log(`room: could not resolve incident ${incidentId} (lost every concurrency retry)`);
}

/** A person stages a finding with their own session, the way the war room's
 * "Share a finding" does: `POST /claims`. It waits for a second person; the
 * author's own position never counts. Returns the claim's seq. */
export async function stageClaim(as: Investigator, orgSlug: string, incidentId: string, statement: string, claimClass?: string): Promise<number> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/claims`, {
    method: 'POST',
    token: as.accessToken,
    body: { statement, ...(claimClass ? { claimClass } : {}) },
  });
  if (!res.ok) throw new Error(`staging a claim as ${as.name} failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { claimSeq?: number };
  if (body.claimSeq === undefined) throw new Error(`the claims route answered without a claimSeq: ${JSON.stringify(body)}`);
  return body.claimSeq;
}

/** A human sets the room's status (`status.changed`, a human-only event).
 * Returns the seq it landed on, or null when it could not be appended. */
export async function changeStatus(as: Investigator, orgSlug: string, incidentId: string, status: string, reason: string, log: (l: string) => void): Promise<number | null> {
  let expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: as.accessToken,
      body: { type: 'status.changed', expectedSeq: expected, payload: { status, reason } },
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { seq?: number };
      log(`room: ${as.name} set incident ${incidentId} to ${status}`);
      return body.seq ?? expected;
    }
    if (res.status !== 409) {
      log(`room: could not set incident ${incidentId} to ${status} (${res.status} ${(await res.text()).slice(0, 160)})`);
      return null;
    }
    expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
  }
  log(`room: could not set incident ${incidentId} to ${status} (lost every concurrency retry)`);
  return null;
}

/** Sets the incident's severity the way the war room's severity menu does (`severity.changed`). */
export async function changeSeverity(as: Investigator, orgSlug: string, incidentId: string, severity: string, log: (l: string) => void): Promise<number | null> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const expected = (await headSeq(as.accessToken, orgSlug, incidentId)) + 1;
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: as.accessToken,
      body: { type: 'severity.changed', expectedSeq: expected, payload: { severity, previous: null } },
    });
    if (res.ok) {
      log(`room: ${as.name} set incident ${incidentId} to ${severity}`);
      return ((await res.json().catch(() => ({}))) as { seq?: number }).seq ?? expected;
    }
    if (res.status !== 409) {
      log(`room: could not set incident ${incidentId} to ${severity} (${res.status} ${(await res.text()).slice(0, 160)})`);
      return null;
    }
  }
  return null;
}

export { headSeq };
