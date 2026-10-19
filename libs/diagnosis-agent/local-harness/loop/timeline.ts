// loop/timeline.ts — what one read of a room's timeline says about how fast it
// moved. Pure over the event array (`GET /o/:slug/incidents/:id/events`), so it
// is unit-tested with hand-built events; the runner reads the timeline ONCE per
// room and never polls for these (a thing that has not happened yet is null).
//
// Event type names are the ones the product writes: `incident.opened`,
// `agent.step`, `agent.widget.*` and `widget.*`, `agent.run.concluded`,
// `claim.staged` / `claim.admitted` (payload.claimSeq names the staged row),
// `status.changed` (payload.status) and `postmortem.*`.

export interface LoopEvent {
  seq?: number;
  type?: string;
  /** The API's field; `at` and `timestamp` are read too so a renamed field degrades to nulls, not a crash. */
  occurredAt?: string;
  at?: string;
  timestamp?: string;
  payload?: Record<string, unknown>;
}

export function eventTime(e: LoopEvent): number | null {
  const raw = e.occurredAt ?? e.at ?? e.timestamp;
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

/** The room's opening: `incident.opened`, else the earliest stamped event. */
export function roomOpenedAt(events: LoopEvent[]): number | null {
  const opened = events.find((e) => e.type === 'incident.opened');
  const t = opened ? eventTime(opened) : null;
  if (t !== null) return t;
  const times = events.map(eventTime).filter((x): x is number => x !== null);
  return times.length ? Math.min(...times) : null;
}

/** The status the last `status.changed` set, lower-cased; null when none was ever appended. */
export function lastStatus(events: LoopEvent[]): string | null {
  let status: string | null = null;
  for (const e of events) {
    if (e.type !== 'status.changed') continue;
    const s = e.payload?.['status'];
    if (typeof s === 'string' && s.trim()) status = s.trim().toLowerCase();
  }
  return status;
}

const isWidgetEvent = (type: string | undefined): boolean => !!type && (type.startsWith('agent.widget.') || type.startsWith('widget.'));

function firstTime(events: LoopEvent[], match: (e: LoopEvent) => boolean, notBefore: number | null = null): number | null {
  for (const e of events) {
    if (!match(e)) continue;
    const t = eventTime(e);
    if (t === null) continue;
    if (notBefore !== null && t < notBefore) continue;
    return t;
  }
  return null;
}

export type TimelineTimings = Record<
  'roomOpenToFirstStepMs' | 'roomOpenToFirstWidgetMs' | 'roomOpenToConcludedMs' | 'runStartedToConcludedMs' | 'stagedToAdmittedMs' | 'resolveToPostmortemMs',
  number | null
>;

export function timelineTimings(events: LoopEvent[]): TimelineTimings {
  const open = roomOpenedAt(events);
  const since = (t: number | null): number | null => (t !== null && open !== null ? Math.max(0, t - open) : null);

  // First claim.staged to its own admission (payload.claimSeq points back at the staged seq).
  let stagedToAdmittedMs: number | null = null;
  const staged = events.filter((e) => e.type === 'claim.staged' && typeof e.seq === 'number').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))[0];
  if (staged) {
    const stagedAt = eventTime(staged);
    const admitted = events.find((e) => e.type === 'claim.admitted' && Number(e.payload?.['claimSeq']) === staged.seq);
    const admittedAt = admitted ? eventTime(admitted) : null;
    if (stagedAt !== null && admittedAt !== null) stagedToAdmittedMs = Math.max(0, admittedAt - stagedAt);
  }

  // The first resolve, then the first postmortem event after it.
  let resolveToPostmortemMs: number | null = null;
  const resolved = events.find((e) => e.type === 'status.changed' && String(e.payload?.['status'] ?? '').toLowerCase() === 'resolved');
  const resolvedAt = resolved ? eventTime(resolved) : null;
  if (resolvedAt !== null) {
    const pm = firstTime(events, (e) => !!e.type && e.type.startsWith('postmortem.') && (e.seq ?? 0) > (resolved?.seq ?? -1), resolvedAt);
    if (pm !== null) resolveToPostmortemMs = pm - resolvedAt;
  }

  // Beacon's own run: the room can sit idle before the runner starts it (a scenario room's plays
  // take a minute first), so the run is also timed from its own start.
  const runStarted = firstTime(events, (e) => e.type === 'agent.run.started');
  const concluded = firstTime(events, (e) => e.type === 'agent.run.concluded', runStarted);

  return {
    roomOpenToFirstStepMs: since(firstTime(events, (e) => e.type === 'agent.step')),
    roomOpenToFirstWidgetMs: since(firstTime(events, (e) => isWidgetEvent(e.type))),
    roomOpenToConcludedMs: since(firstTime(events, (e) => e.type === 'agent.run.concluded')),
    runStartedToConcludedMs: runStarted !== null && concluded !== null ? concluded - runStarted : null,
    stagedToAdmittedMs,
    resolveToPostmortemMs,
  };
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
  /** Injected so a test needs no real clock. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Read the timeline until `match` finds an event or the budget is spent. Used
 * for one thing only: letting Beacon finish before a model-bearing tier closes
 * its room. Returns the matching event, or null on timeout. A read that throws
 * (a 500 while core-api is busy) is retried, not fatal. */
export async function waitForEvent(read: () => Promise<LoopEvent[]>, match: (e: LoopEvent) => boolean, o: WaitOptions): Promise<LoopEvent | null> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const deadline = now() + o.timeoutMs;
  for (;;) {
    try {
      const hit = (await read()).find(match);
      if (hit) return hit;
    } catch {
      /* try again until the deadline */
    }
    if (now() + o.intervalMs > deadline) return null;
    await sleep(o.intervalMs);
  }
}

/** Beacon is done when it concluded or gave up; either is an event on the timeline. */
export const isBeaconDone = (e: LoopEvent): boolean => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup';

export type DiagnoseOutcome = 'started' | 'already-running' | 'refused';

/** `POST /o/:slug/incidents/:id/diagnose`: 201 or 202 started a run, 409 means one is already going
 * (the wait that follows is then still the right thing to do), anything else was refused. */
export function diagnoseOutcome(status: number): DiagnoseOutcome {
  if (status === 201 || status === 202 || status === 200) return 'started';
  if (status === 409) return 'already-running';
  return 'refused';
}

/** Has a Beacon run ever started on this room (so a second `diagnose` would be a second run)? */
export const hasBeaconRun = (events: LoopEvent[]): boolean =>
  events.some((e) => e.type === 'agent.run.started' || e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup');
