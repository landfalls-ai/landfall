// checks/run-progress.ts — specs/20260921-101054-war-room-chat-context (T025,
// User Story 1, research.md R5): the room's run-progress row folds
// `agent.run.started` … `agent.run.concluded|gaveup` into one live row whose
// checklist lines are `agent.step` events. This check reads the completed
// incident timeline and passes when at least one `agent.step` landed strictly
// between a run's `agent.run.started` and that run's own terminal event — i.e.
// the engine really narrated a step while a run was open (tools.mjs's
// `stepTextFor`, T024), not before it started and not after it ended.
//
// Evidence is the seq of the first such step. A run with no terminal event yet
// is not counted: a step inside an unfinished run is not proof the row can fold.
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

const RUN_STARTED = 'agent.run.started';
const RUN_TERMINAL = new Set(['agent.run.concluded', 'agent.run.gaveup']);
const STEP = 'agent.step';

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

/** [startSeq, endSeq] of every run that has both a start and its own terminal row. */
export function closedRuns(timeline: TimelineEvent[]): Array<{ startSeq: number; endSeq: number }> {
  const ordered = [...timeline].filter((e) => typeof e.seq === 'number').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const runs: Array<{ startSeq: number; endSeq: number }> = [];
  let open: number | undefined;
  for (const e of ordered) {
    if (e.type === RUN_STARTED) open = e.seq;
    else if (open !== undefined && e.type && RUN_TERMINAL.has(e.type)) {
      runs.push({ startSeq: open, endSeq: e.seq as number });
      open = undefined;
    }
  }
  return runs;
}

/** The first `agent.step` (with real text) lying strictly inside a closed run, if any. */
export function firstStepInsideRun(timeline: TimelineEvent[]): TimelineEvent | undefined {
  const runs = closedRuns(timeline);
  return timeline
    .filter((e) => e.type === STEP && typeof e.seq === 'number' && String(e.payload?.text ?? '').trim().length > 0)
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .find((e) => runs.some((r) => (e.seq as number) > r.startSeq && (e.seq as number) < r.endSeq));
}

export async function runRunProgressCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const start = Date.now();
  const timeline: TimelineEvent[] = await getTimeline(accessToken, orgSlug, incidentId);
  const runs = closedRuns(timeline);
  const step = firstStepInsideRun(timeline);

  if (!step) {
    const stepsAnywhere = timeline.filter((e) => e.type === STEP).length;
    return makeCheck({
      id: 'run-progress-row',
      verdict: 'fail',
      evidence: {},
      shortfall:
        runs.length === 0
          ? `no closed run (${RUN_STARTED} followed by ${[...RUN_TERMINAL].join('|')}) on the timeline`
          : `${runs.length} closed run(s) but no ${STEP} with text landed between a run's start and its end (${stepsAnywhere} ${STEP} row(s) elsewhere)`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  // FR-018: the evidence is a real, agent-narrated step inside a real run — not
  // merely the absence of an error.
  return makeCheck({
    id: 'run-progress-row',
    verdict: 'pass',
    evidence: { seq: step.seq },
    shortfall: null,
    durationMs: Date.now() - start,
    genuineEvidence: true,
  });
}
