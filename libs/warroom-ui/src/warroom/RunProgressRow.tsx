// RunProgressRow — feature 20260921-101054-war-room-chat-context (FR-009,
// research R5). One row per investigation run: the header says what Beacon
// is doing, the checklist lists the `agent.step` lines the run has narrated
// (✓ done, ● the one in flight), and once the run ends the whole thing folds
// to a one-line `<details>` summary. `agent.query` rows are NOT here — they
// stay inside "how I got here", coalesced by the existing query-group path.
import React from 'react';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import type { Run } from '../lib/projections/runs';

export interface RunProgressRowProps {
  run: Run;
  /** The visible timeline, for the terminal row's error text and timestamps. */
  events: readonly IncidentEvent[];
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The one-line summary a finished run folds to: "N steps · M queries". */
export function runSummary(run: Run): string {
  return `${plural(run.steps.length, 'step', 'steps')} · ${plural(
    run.querySeqs.length,
    'query',
    'queries',
  )}`;
}

export function runHeadline(run: Run): string {
  switch (run.status) {
    case 'running':
      return `${AGENT_NAME} is investigating`;
    case 'concluded':
      return 'Investigation concluded';
    case 'gaveup':
      return `${AGENT_NAME} gave up`;
    default:
      return `${AGENT_NAME} is investigating`;
  }
}

function focusLine(run: Run): string | null {
  if (!run.focus) return null;
  const who = run.focusedBy?.displayName ?? run.focusedBy?.humanActorId ?? 'someone';
  return `focused by ${who} on ${run.focus}`;
}

export function RunProgressRow({ run, events }: RunProgressRowProps): React.ReactElement {
  const running = run.status === 'running';
  const focus = focusLine(run);
  const terminal =
    run.endedSeq != null ? events.find((e) => e.seq === run.endedSeq) : undefined;
  // A gave-up run's error can be a whole engine dump; the row shows one line
  // of it and the rest stays in the timeline row for anyone who opens it.
  const error =
    run.status === 'gaveup' && typeof terminal?.payload?.error === 'string'
      ? clipError(String(terminal.payload.error))
      : null;

  const steps = run.steps;
  const list = steps.length > 0 && (
    <ul className="wr-run-steps">
      {steps.map((s, i) => {
        const live = running && i === steps.length - 1;
        return (
          <li
            key={s.seq}
            data-seq={s.seq}
            className={`wr-run-step ${live ? 'wr-run-step--live' : 'wr-run-step--done'}`}
          >
            <span className="wr-run-mark" aria-hidden="true">
              {live ? '●' : '✓'}
            </span>
            <span className="wr-run-step-text">{s.text}</span>
          </li>
        );
      })}
    </ul>
  );

  const head = (
    <span className="wr-run-head">
      <span className="wr-run-title">{runHeadline(run)}</span>
      {focus ? <span className="wr-run-focus"> · {focus}</span> : null}
      {error ? <span className="wr-run-error"> · {error}</span> : null}
    </span>
  );

  if (running) {
    return (
      <div className="wr-run wr-run--running" data-testid="run-progress-row">
        {head}
        {list || (
          <div className="wr-run-steps wr-run-steps--empty">
            <span className="wr-run-step wr-run-step--live">
              <span className="wr-run-mark" aria-hidden="true">
                ●
              </span>
              <span className="wr-run-step-text">Starting…</span>
            </span>
          </div>
        )}
      </div>
    );
  }

  const summary = runSummary(run);
  return (
    <details
      className={`wr-run wr-run--${run.status}`}
      data-testid="run-progress-row"
    >
      <summary className="wr-run-summary">
        {head}
        <span className="wr-run-counts"> · {summary}</span>
      </summary>
      {list || <div className="wr-run-steps wr-run-steps--empty">No steps were narrated.</div>}
    </details>
  );
}

export const RUN_ERROR_MAX = 160;

/** One line, at most RUN_ERROR_MAX characters, never mid-word when avoidable. */
export function clipError(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= RUN_ERROR_MAX) return oneLine;
  const cut = oneLine.slice(0, RUN_ERROR_MAX);
  const atWord = cut.lastIndexOf(' ');
  return `${atWord > RUN_ERROR_MAX / 2 ? cut.slice(0, atWord) : cut}…`;
}
