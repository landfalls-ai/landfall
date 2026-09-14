// GuardrailIndicator.tsx — the compact, always-visible guardrail status
// (Landfall Edge T171; FR-037, FR-040, SC-012), revised 2026-09-13 (operator
// directive: macOS-native chrome — a persistent paragraph on every page read
// as clutter, not as safety copy).
//
// ⚠️ THE BINDING REQUIREMENT IS "NEVER HIDDEN, NEVER INFERRED" — NOT "ALWAYS
// PRINTED IN FULL." `GuardrailStatus.tsx`'s own header still states the real
// constraint: an investigator must be able to tell, at a glance, whether
// anything is watching their agent, and the full limit sentence
// (`guardrail-view.ts`'s `GUARDRAIL_LIMIT`) must never be reachable only
// through documentation. Both hold here: the DOT is unconditional and
// identical across every page (Welcome included, before sign-in even
// happens); the full explanation is one click away, never zero and never
// more than one. What changed is not the guarantee, only whether the
// paragraph is force-printed on every screen or opened on demand — the same
// distinction macOS's own menu-bar icons make between an always-visible glyph
// and a panel you open to read more.
//
// ⚠️ STILL THE SAME `GuardrailStatus` COMPONENT, UNCHANGED, INSIDE THE
// POPOVER. This file does not rewrite the compliance copy or its rules
// (`buildGuardrailView`'s three states, the unconditional limit, T174's
// enforcement distinction) — it only changes where that component is
// mounted. `AttachModePicker.tsx` already carries the PER-TIER guardrail
// enforcement chips inline with the decision they belong to; this indicator
// is the machine-wide summary, not a second copy of the per-harness detail.
import { useEffect, useRef, useState, type JSX } from 'react';

import { StatusDot } from '@landfall/warroom-ui';

import { GuardrailStatus, type GuardrailStatusProps } from './GuardrailStatus';
import { buildGuardrailView } from './guardrail-view';

export type GuardrailIndicatorProps = GuardrailStatusProps;

export function GuardrailIndicator(props: GuardrailIndicatorProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const view = buildGuardrailView(props);

  // Click-outside closes the popover — the same convention `OrgSwitcher`'s
  // overlay and every native macOS popover use: it is dismissed by the next
  // thing the person does, not left pinned open competing for attention.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  return (
    <div className="edge-guardrail-indicator" ref={ref}>
      <button
        type="button"
        className="edge-guardrail-indicator__trigger"
        aria-expanded={open}
        aria-label={`Guardrail status: ${view.label}. Click for details.`}
        onClick={() => setOpen((v) => !v)}
      >
        <StatusDot tone={view.tone === 'success' ? 'success' : view.tone === 'warning' ? 'warning' : 'neutral'} />
        <span>{view.label}</span>
      </button>
      {open ? (
        <div className="edge-guardrail-indicator__popover" role="dialog" aria-label="Guardrail status" data-explains="guardrails">
          <GuardrailStatus {...props} />
        </div>
      ) : null}
    </div>
  );
}
