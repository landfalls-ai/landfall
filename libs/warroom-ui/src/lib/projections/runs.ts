// runs — a pure fold of the timeline into investigation runs (feature
// 20260921-101054-war-room-chat-context, research R5/R16, data-model
// "Projections"). `agent.run.started` opens a run; the first later
// `agent.run.concluded` / `agent.run.gaveup` closes it. `agent.step` rows become
// checklist lines, `agent.query` rows stay inside "how I got here".
//
// Pure and dependency-free on purpose: the server's `isRunActive`
// (diagnosis.service.ts) is not importable from the web bundle, and the roster
// and the run progress row need the same answer from the same events.

import type { IncidentEvent } from '../../api/incidents';

export type RunStatus = 'running' | 'concluded' | 'gaveup';

export interface RunStep {
  seq: number;
  text: string;
}

export interface Run {
  /** seq of the `agent.run.started` event; the run's identity. */
  startedSeq: number;
  status: RunStatus;
  /** seq of the terminal event, when the run is over. */
  endedSeq?: number;
  steps: RunStep[];
  /** seqs of the `agent.query` rows that belong to this run. */
  querySeqs: number[];
  focus?: string;
  focusedBy?: { humanActorId: string; displayName?: string };
  model?: string;
}

export type BeaconState = 'idle' | 'investigating' | 'replying';

const TERMINAL: Record<string, RunStatus> = {
  'agent.run.concluded': 'concluded',
  'agent.run.gaveup': 'gaveup',
};

function seqOf(e: IncidentEvent): number {
  return typeof e.seq === 'number' ? e.seq : -1;
}

function bySeq(events: IncidentEvent[]): IncidentEvent[] {
  return [...events].sort((a, b) => seqOf(a) - seqOf(b));
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Every run on the timeline, oldest first. A step whose `payload.runSeq`
 * names a run is attached to that run even if it arrives out of order;
 * otherwise a step or query is attached to whichever run is open at its seq.
 */
export function projectRuns(events: IncidentEvent[]): Run[] {
  const runs: Run[] = [];
  const byStart = new Map<number, Run>();
  let open: Run | undefined;

  for (const e of bySeq(events)) {
    const seq = seqOf(e);
    if (seq < 0) continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;

    if (e.type === 'agent.run.started') {
      const focusedBy = p.focusedBy as Run['focusedBy'] | undefined;
      const run: Run = {
        startedSeq: seq,
        status: 'running',
        steps: [],
        querySeqs: [],
        focus: str(p.focus),
        focusedBy:
          focusedBy && typeof focusedBy === 'object' && str(focusedBy.humanActorId)
            ? { humanActorId: focusedBy.humanActorId, displayName: str(focusedBy.displayName) }
            : undefined,
        model: str(p.model),
      };
      runs.push(run);
      byStart.set(seq, run);
      open = run;
      continue;
    }

    const terminal = TERMINAL[e.type];
    if (terminal) {
      if (open) {
        open.status = terminal;
        open.endedSeq = seq;
        open = undefined;
      }
      continue;
    }

    if (e.type === 'agent.step') {
      const target =
        (typeof p.runSeq === 'number' ? byStart.get(p.runSeq) : undefined) ?? open;
      if (target) target.steps.push({ seq, text: str(p.text) ?? '' });
      continue;
    }

    if (e.type === 'agent.query') {
      const target =
        (typeof p.runSeq === 'number' ? byStart.get(p.runSeq) : undefined) ?? open;
      if (target) target.querySeqs.push(seq);
    }
  }

  return runs;
}

/** The run still in progress, if the most recent one has not ended. */
export function activeRun(events: IncidentEvent[]): Run | undefined {
  const runs = projectRuns(events);
  const last = runs[runs.length - 1];
  return last && last.status === 'running' ? last : undefined;
}

/**
 * What Beacon is doing right now, for the roster: `investigating` while a
 * run is open; otherwise `replying` when an `agent.reaction` claim marker is
 * newer than the last `agent.message` (the reply it precedes has not landed
 * yet); otherwise `idle`.
 */
export function beaconState(events: IncidentEvent[]): BeaconState {
  if (activeRun(events)) return 'investigating';
  let lastReaction = -1;
  let lastMessage = -1;
  for (const e of events) {
    const seq = seqOf(e);
    if (e.type === 'agent.reaction' && seq > lastReaction) lastReaction = seq;
    else if (e.type === 'agent.message' && seq > lastMessage) lastMessage = seq;
  }
  return lastReaction >= 0 && lastReaction > lastMessage ? 'replying' : 'idle';
}
