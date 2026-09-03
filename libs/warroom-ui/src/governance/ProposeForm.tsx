// ProposeForm — stage a finding into the main context's waiting list
// (Main-Context Governance, feature 20260903-101046). Extracted from the first
// widget so the Context page and the canvas bar share one form.
import React from 'react';

import { Button } from '../ds';
import type { ClaimClass } from '../api/admission';

const CLAIM_CLASSES: ClaimClass[] = ['observation', 'correlation', 'causal', 'directive'];

export function ProposeForm({ onStage }: { onStage: (statement: string, claimClass: ClaimClass, confidence?: number) => void }): React.ReactElement {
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
  };
  return (
    <div data-testid="propose-form" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        className="ds-textarea"
        rows={2}
        placeholder="Propose to main context — e.g. “the origin rollback at 14:02 caused the 5xx spike”"
        aria-label="Statement"
        value={statement}
        onChange={(e) => setStatement(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="ds-select" aria-label="Claim class" value={claimClass} onChange={(e) => setClaimClass(e.target.value as ClaimClass)}>
          {CLAIM_CLASSES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          className="ds-input"
          type="number"
          min={0}
          max={1}
          step={0.05}
          style={{ width: 110 }}
          placeholder="confidence 0–1"
          aria-label="Stated confidence (0 to 1, optional)"
          aria-invalid={!confidenceValid}
          value={confidence}
          onChange={(e) => setConfidence(e.target.value)}
        />
        <Button variant="ghost" small disabled={!trimmed || !confidenceValid} onClick={submit}>
          Propose to main context
        </Button>
        {!confidenceValid && (
          <span className="ds-muted" style={{ fontSize: 12 }}>
            confidence must be between 0 and 1
          </span>
        )}
      </div>
    </div>
  );
}
