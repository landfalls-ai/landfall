// Toggle — a minimal accessible on/off switch for the design system
// (feature 024). Styled in ds.css (.ds-toggle*). Controlled component.
import React from 'react';

interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
}

export function Toggle({ checked, onChange, disabled, label, id }: ToggleProps): React.ReactElement {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`ds-toggle${checked ? ' ds-toggle--on' : ''}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <span className="ds-toggle-knob" aria-hidden="true" />
    </button>
  );
}
