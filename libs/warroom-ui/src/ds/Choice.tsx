// Choice, specs/20261018-ui-overhaul (T024, contracts/ui-components.md). A
// radio or a checkbox beside its label on a `20px 1fr` grid, so the control is
// always the first thing on the line and never stretches. (The Governance page
// had a radio at 100% width, pushed away from its text.) The InfoTip sits
// beside the label, not inside it, so the control's name stays the label.
import React from 'react';

export interface ChoiceProps {
  type: 'radio' | 'checkbox';
  name?: string;
  value?: string;
  checked: boolean;
  /** The native change event, so existing handlers move over unchanged. */
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  label: React.ReactNode;
  /** One quiet line under the label; the control is described by it. */
  description?: React.ReactNode;
  info?: React.ReactNode;
  disabled?: boolean;
}

export function Choice({
  type,
  name,
  value,
  checked,
  onChange,
  label,
  description,
  info,
  disabled,
}: ChoiceProps): React.ReactElement {
  const base = React.useId();
  const inputId = `${base}-input`;
  const descId = description ? `${base}-desc` : undefined;
  return (
    <div className={`ds-choice${disabled ? ' ds-choice--disabled' : ''}`}>
      <input
        id={inputId}
        className="ds-choice-input"
        type={type}
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        aria-describedby={descId}
      />
      <div className="ds-choice-main">
        <div className="ds-choice-head">
          <label className="ds-choice-label" htmlFor={inputId}>
            {label}
          </label>
          {info}
        </div>
        {description && (
          <div className="ds-choice-desc" id={descId}>
            {description}
          </div>
        )}
      </div>
    </div>
  );
}
