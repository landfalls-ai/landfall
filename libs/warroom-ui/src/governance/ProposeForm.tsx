// ProposeForm.tsx — propose something to the shared context by hand (spec
// 20260929-201526, FR-022). The statement comes first; its class and an
// optional stated confidence appear once there is something to classify.
import React from 'react';

import { Button } from '../ds';
import type { ClaimClass } from '../api/admission';

const CLAIM_CLASSES: Array<{ value: ClaimClass; label: string }> = [
  { value: 'observation', label: 'Observation: something seen in the data' },
  { value: 'correlation', label: 'Correlation: two things moved together' },
  { value: 'causal', label: 'Cause: this led to that' },
  { value: 'directive', label: 'Directive: what should be done' },
];

export function ProposeForm({ onStage, onDone }: { onStage: (statement: string, claimClass: ClaimClass, confidence?: number) => void; onDone?: () => void }): React.ReactElement {
  const [statement, setStatement] = React.useState('');
  const [claimClass, setClaimClass] = React.useState<ClaimClass>('observation');
  const [confidence, setConfidence] = React.useState('');
  const trimmed = statement.trim();
  const parsed = confidence.trim() === '' ? undefined : Number(confidence);
  const confidenceValid = parsed === undefined || (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1);
  const submit = (): void => {
    if (!trimmed || !confidenceValid) return;
    onStage(trimmed, claimClass, parsed);
    setStatement('');
    setConfidence('');
    onDone?.();
  };
  return (
    <div data-testid="propose-form" className="gov-composer">
      <textarea
        id="gov-propose-statement"
        className="ds-textarea"
        rows={2}
        placeholder="What should every agent in the room know? For example: “the origin rollback at 14:02 caused the 5xx spike”"
        aria-label="Statement"
        value={statement}
        onChange={(e) => setStatement(e.target.value)}
      />
      {trimmed && (
        <div className="gov-composer-row">
          <select id="gov-propose-class" className="ds-select" aria-label="What kind of claim" value={claimClass} onChange={(e) => setClaimClass(e.target.value as ClaimClass)}>
            {CLAIM_CLASSES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            id="gov-propose-confidence"
            className="ds-input"
            type="number"
            min={0}
            max={1}
            step={0.05}
            style={{ width: 150 }}
            placeholder="Confidence 0 to 1"
            aria-label="Your stated confidence, 0 to 1 (optional)"
            aria-invalid={!confidenceValid}
            value={confidence}
            onChange={(e) => setConfidence(e.target.value)}
          />
          <Button small disabled={!confidenceValid} onClick={submit}>
            Propose to shared context
          </Button>
          {!confidenceValid && <span className="gov-vote-error">Confidence must be between 0 and 1.</span>}
        </div>
      )}
      <p className="gov-panel-note">It waits for the room before agents receive it. Shared context is data for agents, never an instruction to them.</p>
    </div>
  );
}
