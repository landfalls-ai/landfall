// StageControl — feature 20260818 (incident-lifecycle-workflows). The human
// control that advances an incident's lifecycle stage, mirroring
// ResolveControl.tsx exactly: it appends the `stage.changed` event the
// backbone folds (`incident-events.ts`) and `WorkflowStepRunnerService`
// reacts to. Human-only by construction: no MCP tool, and the server
// refuses the event from an edge/guest principal.
import React from 'react';
import { Button } from '../ds';
import type { LifecycleStage } from '../api/incidents';
import { READ_ONLY_HINT } from '../lib/readOnly';

/** The four stages in the order an incident moves through them. */
export const STAGES: readonly LifecycleStage[] = ['triggered', 'converging', 'mitigating', 'landfall'];

const NEXT_STAGE: Record<LifecycleStage, LifecycleStage | null> = {
  triggered: 'converging',
  converging: 'mitigating',
  mitigating: 'landfall',
  landfall: null,
};

// Design revision 2026-09-03: the current stage reads as a state
// ("Mitigating"), the step forward as a destination ("→ Landfall").
export const STAGE_LABEL: Record<LifecycleStage, string> = {
  triggered: 'Triggered',
  converging: 'Converging',
  mitigating: 'Mitigating',
  landfall: 'Landfall',
};

export interface StageControlProps {
  stage: LifecycleStage | null | undefined;
  archived?: boolean;
  /** specs/20261018-ui-overhaul (R4): the incident has ended (resolved, closed,
   * mitigated, recovered, done; `lib/incidentEnd.ts`). Like an archived room it
   * offers no stage advance: a resolved room showing "→ Converging" was wrong. */
  ended?: boolean;
  /** A viewer who may not write: the stages stay in view, disabled, and say why. */
  readOnly?: boolean;
  pending?: boolean;
  error?: string | null;
  onAdvance: (stage: LifecycleStage) => void;
  compact?: boolean;
  /**
   * `inline` (default): the current stage and one button to the next.
   * `list` (specs/20261018-ui-overhaul, T036): the four stages as a list for the state
   * pill's popover. Forward only, one step at a time: `WorkflowStepRunnerService`
   * reacts to every `stage.changed`, so a list that skipped ahead or went back would
   * run stage workflows out of order. Only the NEXT stage is enabled.
   */
  layout?: 'inline' | 'list';
}

export function StageControl({
  stage,
  archived = false,
  ended = false,
  readOnly = false,
  pending = false,
  error,
  onAdvance,
  compact = false,
  layout = 'inline',
}: StageControlProps): React.ReactElement | null {
  if (archived || ended) return null;
  const current: LifecycleStage = stage ?? 'triggered';
  const next = NEXT_STAGE[current];
  if (layout === 'list') {
    const at = STAGES.indexOf(current);
    return (
      <div className="wr-pick-list" role="group" aria-label="Incident stage" data-testid="stage-list">
        {STAGES.map((s, i) => {
          const isCurrent = i === at;
          const isNext = s === next;
          return (
            <button
              key={s}
              type="button"
              className="wr-pick"
              disabled={readOnly || pending || !isNext}
              aria-current={isCurrent ? 'step' : undefined}
              title={
                readOnly
                  ? READ_ONLY_HINT
                  : isNext
                    ? `Advance to ${STAGE_LABEL[s]}`
                    : isCurrent
                      ? undefined
                      : 'Stages move forward one step at a time'
              }
              onClick={() => onAdvance(s)}
            >
              {isNext && pending ? 'Advancing…' : STAGE_LABEL[s]}
              {isCurrent ? ' · current' : ''}
            </button>
          );
        })}
        {error && (
          <span className="wr-stage-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }
  return (
    <span className="wr-stage">
      <span className="wr-stage-current">{STAGE_LABEL[current]}</span>
      {next && (
        <Button
          variant="outline"
          small={compact}
          busy={pending}
          disabled={readOnly}
          onClick={() => onAdvance(next)}
          title={readOnly ? READ_ONLY_HINT : `Advance to ${STAGE_LABEL[next]}`}
        >
          {pending ? 'Advancing…' : `→ ${STAGE_LABEL[next]}`}
        </Button>
      )}
      {error && (
        <span className="wr-stage-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
