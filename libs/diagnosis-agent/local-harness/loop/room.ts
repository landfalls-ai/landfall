// loop/room.ts — what the runner itself does to a room, as the org owner: keep a
// working owner session between iterations, close the room, read its timeline,
// wait for Beacon, and drive the demo sandbox (practice) routes.
//
// The harnesses already know how to do some of this for their own rooms; the
// runner repeats it here because it must also work when a harness crashed before
// its own cleanup, which is exactly when an open room would make the next
// iteration's alert fold into it (alert dedup, #2168).
import { existsSync, readFileSync } from 'node:fs';
import { api } from '../bootstrap';
import { sessionCachePath } from '../collab/fleet';
import { readTimeline } from '../collab/incident';
import type { EndMode, Investigator } from '../collab/types';
import { changeStatus } from '../terminal/room';
import type { CheckRow } from './summary';
import { diagnoseOutcome, isBeaconDone, waitForEvent, type LoopEvent } from './timeline';

interface CachedSessions {
  orgSlug?: string;
  users?: Array<{ email: string; accessToken: string }>;
}

/** The org's own cache file (`session-<org>.json`), the one every child harness
 * of this loop refreshes; a run against another org never touches it. */
function cachedToken(orgSlug: string, email: string): string | null {
  const path = sessionCachePath(orgSlug);
  if (!existsSync(path)) return null;
  try {
    const cache = JSON.parse(readFileSync(path, 'utf8')) as CachedSessions;
    if (cache.orgSlug !== orgSlug) return null;
    return cache.users?.find((u) => u.email === email)?.accessToken ?? null;
  } catch {
    return null; // a child is mid-write; the in-memory token is the fallback
  }
}

/** The org owner's session, kept alive across a loop that can run for hours.
 * Access tokens expire; every child harness refreshes the cache when it finds
 * its token stale, so the runner re-reads the cache before it acts and signs in
 * again only when no cached token still holds member access. */
export class OwnerSession {
  constructor(
    private owner: Investigator,
    private readonly orgSlug: string,
  ) {}

  get token(): string {
    return this.owner.accessToken;
  }

  get investigator(): Investigator {
    return { ...this.owner };
  }

  async fresh(log: (line: string) => void): Promise<void> {
    const candidates = [cachedToken(this.orgSlug, this.owner.email), this.owner.accessToken].filter((t): t is string => !!t);
    for (const token of candidates) {
      const probe = await api(`/o/${this.orgSlug}/incidents?limit=1`, { token });
      if (probe.ok) {
        this.owner = { ...this.owner, accessToken: token };
        return;
      }
    }
    if (!this.owner.password) throw new Error(`the owner session for ${this.owner.email} expired and no password is known to sign in again`);
    const res = await api('/auth/login', { method: 'POST', body: { email: this.owner.email, password: this.owner.password, orgSlug: this.orgSlug } });
    if (res.status === 429) throw new Error('rate limited on /auth/login (10 per minute) while renewing the owner session; wait a minute and rerun');
    if (!res.ok) throw new Error(`renewing the owner session failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { accessToken?: string };
    if (!body.accessToken) throw new Error('login returned no accessToken while renewing the owner session');
    this.owner = { ...this.owner, accessToken: body.accessToken };
    log(`owner session: signed in again as ${this.owner.name}`);
  }
}

export async function readEvents(session: OwnerSession, orgSlug: string, incidentId: string): Promise<LoopEvent[]> {
  return (await readTimeline(session.token, orgSlug, incidentId)) as LoopEvent[];
}

/** The room's projected status, lower-cased; null when the route does not say. */
export async function currentStatus(session: OwnerSession, orgSlug: string, incidentId: string): Promise<string | null> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/state`, { token: session.token });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { state?: { status?: unknown } };
  return typeof body.state?.status === 'string' ? body.state.status.toLowerCase() : null;
}

export interface EndResult {
  endedWith: string;
  endedBy: 'harness' | 'runner' | 'none';
  check: CheckRow | null;
}

/** Make the room end the way the loop asked, whoever does it. A harness that
 * ended it already (its own --end, or a terminal run that resolves its room)
 * is left alone; otherwise the owner appends the human-only `status.changed`.
 * An archived room is final, so asking to resolve one is satisfied as it stands. */
export async function endRoom(
  session: OwnerSession,
  orgSlug: string,
  incidentId: string,
  mode: EndMode,
  reason: string,
  log: (line: string) => void,
): Promise<EndResult> {
  if (mode === 'keep') return { endedWith: 'keep', endedBy: 'none', check: null };
  const wanted = mode === 'resolve' ? 'resolved' : 'archived';
  const started = Date.now();
  const now = await currentStatus(session, orgSlug, incidentId);
  if (now === wanted || now === 'archived') {
    return { endedWith: now, endedBy: 'harness', check: { id: 'room-ended', verdict: 'pass', shortfall: null, durationMs: Date.now() - started, genuineEvidence: true } };
  }
  const seq = await changeStatus(session.investigator, orgSlug, incidentId, wanted, reason, log);
  if (seq !== null) {
    return { endedWith: wanted, endedBy: 'runner', check: { id: 'room-ended', verdict: 'pass', shortfall: null, durationMs: Date.now() - started, genuineEvidence: true } };
  }
  return {
    endedWith: now ?? 'unknown',
    endedBy: 'none',
    check: {
      id: 'room-ended',
      verdict: 'fail',
      shortfall: `the room could not be set to ${wanted} (status was ${now ?? 'unknown'}); the next alert for the same scenario may be folded into it`,
      durationMs: Date.now() - started,
      genuineEvidence: false,
    },
  };
}

/** Start Beacon on the room, as the owner. The collab harness's `--scenario` only fires the
 * trigger; it never starts Beacon, so a scenario room does nothing model-side until this runs.
 * 409 is read as a run already going, which is fine: the wait that follows covers it. The route
 * also 409s for the guided-demo gate, so the response text is kept in the log line and in the
 * passing check's shortfall, where a false "already going" shows. */
export async function startDiagnosis(session: OwnerSession, orgSlug: string, incidentId: string, log: (line: string) => void): Promise<CheckRow> {
  const started = Date.now();
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/diagnose`, { method: 'POST', token: session.token, body: {} });
  const outcome = diagnoseOutcome(res.status);
  const detail = outcome === 'started' ? '' : (await res.text().catch(() => '')).slice(0, 200);
  if (outcome === 'refused') {
    return { id: 'beacon-started', verdict: 'fail', shortfall: `POST diagnose answered ${res.status}: ${detail}`, durationMs: Date.now() - started, genuineEvidence: false };
  }
  const alreadyGoing = outcome === 'already-running' ? `${res.status} read as "a run is already going": ${detail}` : null;
  log(`beacon: ${alreadyGoing ?? `started (${res.status})`}`);
  return { id: 'beacon-started', verdict: 'pass', shortfall: alreadyGoing, durationMs: Date.now() - started, genuineEvidence: true };
}

export interface BeaconWait {
  check: CheckRow;
  concluded: boolean;
  /** Wall time from the start of the wait to the conclusion being seen (10 s resolution); null if it never was. */
  waitedMs: number | null;
}

/** Let Beacon finish before a model-bearing tier reads timings and closes its room. A room
 * closed under a running investigation measures nothing about Beacon. One timeline read every
 * 10 s, no faster; the one place the loop polls. Reported as the `beacon-concluded` check.
 * `shouldStop` ends the wait early (the runner's Ctrl+C flag), so an interrupt is not ignored
 * for the rest of the budget; the check then fails with the shortfall `interrupted`. */
export async function waitForBeacon(
  session: OwnerSession,
  orgSlug: string,
  incidentId: string,
  timeoutMs: number,
  log: (line: string) => void,
  shouldStop?: () => boolean,
): Promise<BeaconWait> {
  const started = Date.now();
  log(`beacon: waiting up to ${Math.round(timeoutMs / 1000)} s for ${incidentId} to conclude`);
  const hit = await waitForEvent(() => readEvents(session, orgSlug, incidentId), isBeaconDone, { timeoutMs, intervalMs: 10_000, ...(shouldStop ? { shouldStop } : {}) });
  const durationMs = Date.now() - started;
  if (hit?.type === 'agent.run.concluded') {
    return { check: { id: 'beacon-concluded', verdict: 'pass', shortfall: null, durationMs, genuineEvidence: true }, concluded: true, waitedMs: durationMs };
  }
  const interrupted = !hit && shouldStop?.() === true;
  const shortfall = interrupted ? 'interrupted' : hit ? `Beacon gave up (agent.run.gaveup at seq ${hit.seq ?? '?'})` : `no agent.run.concluded within ${Math.round(timeoutMs / 1000)} s`;
  return { check: { id: 'beacon-concluded', verdict: 'fail', shortfall, durationMs, genuineEvidence: false }, concluded: false, waitedMs: null };
}

// ── demo sandbox (practice) ─────────────────────────────────────────────────

export interface PracticeRun {
  id: string;
  state: string;
  failure: string | null;
  incidentId: string | null;
  roomUrl: string | null;
}

function toPracticeRun(body: unknown): PracticeRun {
  const b = body as Partial<Record<keyof PracticeRun, unknown>> | null;
  if (!b || typeof b.id !== 'string') throw new Error(`the practice route answered without a run id: ${JSON.stringify(body).slice(0, 200)}`);
  return {
    id: b.id,
    state: String(b.state ?? 'unknown'),
    failure: typeof b.failure === 'string' ? b.failure : null,
    incidentId: typeof b.incidentId === 'string' ? b.incidentId : null,
    roomUrl: typeof b.roomUrl === 'string' ? b.roomUrl : null,
  };
}

/** Fails fast, before any room is opened, when the sandbox is off, busy, or lacks a requested card. */
export async function practicePreflight(session: OwnerSession, orgSlug: string, scenarios: string[]): Promise<void> {
  const status = await api(`/o/${orgSlug}/practice/status`, { token: session.token });
  if (!status.ok) throw new Error(`practice status failed: ${status.status} ${(await status.text()).slice(0, 200)}`);
  const body = (await status.json()) as { enabled?: boolean; current?: { id?: string; state?: string } | null };
  if (!body.enabled) throw new Error('the demo sandbox is off for this org: start core-api with PRACTICE_ENABLED=all (t4 needs it)');
  if (body.current && ['preparing', 'running'].includes(String(body.current.state))) {
    throw new Error(`a demo is already ${body.current.state} (run ${body.current.id}); end it with POST /o/${orgSlug}/practice/runs/${body.current.id}/end, then rerun (PRACTICE_MAX_CONCURRENT is 1)`);
  }
  const catalog = await api(`/o/${orgSlug}/practice/catalog`, { token: session.token });
  if (!catalog.ok) throw new Error(`practice catalog failed: ${catalog.status}`);
  const cards = ((await catalog.json()) as { scenarios?: Array<{ key: string; available: boolean }> }).scenarios ?? [];
  const playable = cards.filter((c) => c.available).map((c) => c.key);
  const missing = scenarios.filter((s) => !playable.includes(s));
  if (missing.length) throw new Error(`not a playable demo card: ${missing.join(', ')}; playable now: ${playable.join(', ') || 'none'}`);
}

export async function startPractice(session: OwnerSession, orgSlug: string, scenario: string): Promise<PracticeRun> {
  const res = await api(`/o/${orgSlug}/practice/runs`, { method: 'POST', token: session.token, body: { scenario } });
  if (res.status === 409) throw new Error(`a demo is already running in ${orgSlug} (one at a time): ${(await res.text()).slice(0, 200)}`);
  if (res.status === 503) throw new Error('the deployment is at its demo capacity');
  if (res.status !== 201 && !res.ok) throw new Error(`starting the demo "${scenario}" failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return toPracticeRun(await res.json());
}

/** Poll until the run leaves `preparing` (2 minutes by default). Resolves with
 * the run in whatever state it ended up; the caller decides what `failed` means. */
export async function waitPracticeReady(session: OwnerSession, orgSlug: string, runId: string, timeoutMs = 120_000, intervalMs = 2_000): Promise<PracticeRun> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await api(`/o/${orgSlug}/practice/runs/${runId}`, { token: session.token });
    if (!res.ok) throw new Error(`reading demo run ${runId} failed: ${res.status}`);
    const run = toPracticeRun(await res.json());
    if (run.state !== 'preparing') return run;
    if (Date.now() + intervalMs > deadline) throw new Error(`demo run ${runId} was still preparing after ${Math.round(timeoutMs / 1000)} s`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** End the demo: the simulation stops, the sandbox is released, the room is archived. 204 on success. */
export async function endPractice(session: OwnerSession, orgSlug: string, runId: string): Promise<{ ok: boolean; detail: string }> {
  const res = await api(`/o/${orgSlug}/practice/runs/${runId}/end`, { method: 'POST', token: session.token });
  if (res.status === 204 || res.ok) return { ok: true, detail: 'ended' };
  return { ok: false, detail: `${res.status} ${(await res.text()).slice(0, 200)}` };
}
