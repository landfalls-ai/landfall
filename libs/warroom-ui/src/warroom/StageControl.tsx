// StageControl — feature 20260818 (incident-lifecycle-workflows). The human
// control that advances an incident's lifecycle stage, mirroring
// ResolveControl.tsx exactly: it appends the `stage.changed` event the
// backbone folds (`incident-events.ts`) and `WorkflowStepRunnerService`
// reacts to. Human-only by construction: no MCP tool, and the server
// refuses the event from an edge/guest principal.
import React from 'react';
import { Button } from '../ds';
import type { LifecycleStage } from '../api/incidents';

const NEXT_STAGE: Record<LifecycleStage, LifecycleStage | null> = {
  triggered: 'converging',
  converging: 'mitigating',
  mitigating: 'landfall',
  landfall: null,
};

// Design revision 2026-09-03: the current stage reads as a state
// ("Mitigating"), the step forward as a destination ("→ Landfall").
const STAGE_LABEL: Record<LifecycleStage, string> = {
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
  pending?: boolean;
  error?: string | null;
  onAdvance: (stage: LifecycleStage) => void;
  compact?: boolean;
}

export function StageControl({
  stage,
  archived = false,
  ended = false,
  pending = false,
  error,
  onAdvance,
  compact = false,
}: StageControlProps): React.ReactElement | null {
  if (archived || ended) return null;
  const current: LifecycleStage = stage ?? 'triggered';
  const next = NEXT_STAGE[current];
  return (
    <span className="wr-stage">
      <span className="wr-stage-current">{STAGE_LABEL[current]}</span>
      {next && (
        <Button
          variant="outline"
          small={compact}
          disabled={pending}
          onClick={() => onAdvance(next)}
          title={`Advance to ${STAGE_LABEL[next]}`}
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
