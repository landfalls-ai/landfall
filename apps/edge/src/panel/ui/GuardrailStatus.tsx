// GuardrailStatus.tsx — guardrail state, shown rather than inferred (Landfall
// Edge T171; FR-037, FR-040, SC-012).
//
// ⚠️ THE WHOLE POINT OF THIS COMPONENT IS THAT ITS *ABSENCE* WOULD BE READ AS
// REASSURANCE. `ConnectionState.tsx` already carries a one-line chip for the
// same three states, and that chip stays — it is what an investigator sees at a
// glance. This is the expanded surface: the state, its age, the enforcement mode
// (T174) and, in every state including `active`, the honest limit.
//
// ⚠️ THE LIMIT IS RENDERED UNCONDITIONALLY. Showing it only on a problem would
// make it read as an error message. It is not an error; it is a permanent
// structural property of a guardrail that lives in a process FR-040 and SC-012
// guarantee the investigator may quit:
//
//   **FR-037 is a guardrail against an agent's MISTAKE, not a control against a
//   determined HUMAN.**
//
// A regulated buyer reading FR-037 as the stronger claim is the specific risk
// research.md R8 records, and the fix is that the product says the true thing in
// the place the claim is made.
//
// ⚠️ AND `stale` IS DRAWN DISTINCTLY FROM BOTH `active` AND `inactive`. It is the
// state where Landfall IS refusing things using rules that may no longer be the
// organization's policy — which is neither "working" nor "off", and a two-state
// badge would have to pick one and be wrong.
import type { JSX } from 'react';

import { Chip, StatusDot } from '@landfall/warroom-ui';

import { DEFAULT_TIER_GUARDRAIL_LIMITS } from '../../daemon/guardrails/hook-gate';
import { buildGuardrailView, type GuardrailViewInput } from './guardrail-view';

export interface GuardrailStatusProps extends GuardrailViewInput {
  /** Show the Default tier's two structural limits (T174 (3)). Passed by the
   * caller rather than derived, because they are a fact about the ATTACH TIER
   * and this component is handed only the guardrail state. */
  showDefaultTierLimits?: boolean;
}

export function GuardrailStatus({
  showDefaultTierLimits,
  ...input
}: GuardrailStatusProps): JSX.Element {
  const view = buildGuardrailView(input);

  return (
    <section className="edge-guardrail" aria-label="Guardrail status">
      <header className="edge-guardrail__header">
        <StatusDot tone={view.tone === 'success' ? 'success' : view.tone === 'warning' ? 'warning' : 'neutral'} />
        <strong>{view.label}</strong>
        {view.asOf ? <Chip tone="neutral">rules as of {view.asOf}</Chip> : null}
      </header>

      <p className="edge-guardrail__detail">{view.detail}</p>

      {/* T174 (2): an advisory session is never presented as an enforcing one. */}
      {view.enforcementDetail ? (
        <p className="edge-guardrail__enforcement" role="status">
          {view.enforcementDetail}
        </p>
      ) : null}

      {/* T174 (3): the two limits that hold on EVERY harness at the Default
          tier. Rendered from the same constant the picker copy uses, so the
          investigator is told the same thing before and after they choose. */}
      {showDefaultTierLimits ? (
        <ul className="edge-guardrail__limits">
          {DEFAULT_TIER_GUARDRAIL_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      ) : null}

      {/* ⚠️ UNCONDITIONAL. See this file's header. */}
      <p className="edge-guardrail__limit">{view.limit}</p>
    </section>
  );
}
