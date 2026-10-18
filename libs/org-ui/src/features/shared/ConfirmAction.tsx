// ConfirmAction — specs/20261018-ui-overhaul (FR-024). A destructive action
// that asks first: the button turns into "<confirm label>" plus Cancel, and
// only the second click acts. The same inline two-step the Architecture map's
// "Confirm delete" already uses, so deleting a maintenance window or revoking a
// key or an assistant no longer happens on a single stray click.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';

interface ConfirmActionProps {
  /** The first button, e.g. "Delete" or "Revoke". */
  label: string;
  /** The confirming button, naming what is destroyed, e.g. "Revoke key". */
  confirmLabel: string;
  /** One short sentence shown while confirming, e.g. "It stops working immediately." */
  consequence?: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  /** Render already in the confirming state (string-render tests). */
  initiallyConfirming?: boolean;
}

export function ConfirmAction({
  label,
  confirmLabel,
  consequence,
  onConfirm,
  disabled = false,
  initiallyConfirming = false,
}: ConfirmActionProps): React.ReactElement {
  const [confirming, setConfirming] = useState(initiallyConfirming);
  const [busy, setBusy] = useState(false);

  if (!confirming) {
    return (
      <Button variant="danger" small disabled={disabled} onClick={() => setConfirming(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span
      className="confirm-action"
      role="group"
      aria-label={confirmLabel}
      style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
    >
      {consequence && <span className="muted small" style={{ margin: 0 }}>{consequence}</span>}
      <Button
        variant="danger"
        small
        disabled={disabled} busy={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setConfirming(false);
          }
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="ghost" small disabled={busy} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </span>
  );
}
