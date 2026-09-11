// CopyField.tsx — a labeled, read-only value with a one-click copy button.
// Extracted (604-aws-iam-onboarding, T025) from BuzzConnectionView.tsx's
// private, unexported local function into a shared component: AwsRoleWizard
// needs the identical "here's a value, copy it" affordance for the external
// id, the trust-policy JSON, and the permission-policy JSON, and this is the
// third copy-button UI in this directory — the first two (Buzz's public key /
// add-member command) already had it right. Behavior is byte-for-byte
// unchanged from the original private version; only its location moved.
import React from 'react';

export function CopyField({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="integ-field">
      <label>{label}</label>
      <div className="integ-copy-row">
        <code className="integ-copy-value" data-testid={`copy-${label.toLowerCase().replace(/\s+/g, '-')}`}>
          {value}
        </code>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            void navigator.clipboard?.writeText(value);
          }}
        >
          Copy
        </button>
      </div>
    </div>
  );
}
