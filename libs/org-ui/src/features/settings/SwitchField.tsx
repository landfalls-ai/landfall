// SwitchField: a Toggle with its visible label beside it, and an optional status
// line under it (specs/20261018-ui-overhaul, T062 and T067). The label is a real
// `<label for>` so clicking the words flips the switch and the switch is named by
// them. Used where a setting saves the moment it flips: Guest access, Denied only
// and Show routine activity in the audit log.
import React from 'react';
import { Toggle } from '@landfall/warroom-ui';
import './settings.css';

interface SwitchFieldProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  /** An InfoTip placed after the label. */
  info?: React.ReactNode;
  /** One live line under the switch, e.g. "On. Guests can join by share link." */
  status?: React.ReactNode;
  disabled?: boolean;
}

export function SwitchField({ checked, onChange, label, info, status, disabled }: SwitchFieldProps): React.ReactElement {
  const id = `sw-${React.useId().replace(/:/g, '')}`;
  return (
    <div className="st-switch">
      <div className="st-switch-row">
        <Toggle id={id} checked={checked} onChange={onChange} disabled={disabled} />
        <label className="st-switch-label" htmlFor={id}>
          {label}
        </label>
        {info}
      </div>
      {status !== undefined && status !== null && (
        <p className="st-switch-status" role="status">
          {status}
        </p>
      )}
    </div>
  );
}
