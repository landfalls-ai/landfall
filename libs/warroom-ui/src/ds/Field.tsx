// Field, specs/20261018-ui-overhaul (T024, contracts/ui-components.md). One
// rhythm for every form control: the label row (with an optional InfoTip after
// it), the control 4px below, at most one hint line, then the error. Fields
// sit 16px apart. Retires the global `label` and `form` rules.
//
// When the control is a single DOM element (`input`, `select`, `textarea`) the
// field wires it up: an `id` the label points at (the control's own, else
// `htmlFor`, else a generated one), `aria-describedby` for the hint and error,
// `aria-invalid` and `aria-required`. A custom component as the child gets
// none of that and must be given the same id through `htmlFor`.
import React from 'react';

export interface FieldProps {
  label: React.ReactNode;
  /** The id of the control the label names. Optional for a single DOM-element child. */
  htmlFor?: string;
  /** One line of help that stays visible. Longer help goes in `info`. */
  hint?: string;
  /** An InfoTip (or similar) placed after the label. */
  info?: React.ReactNode;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}

function joinIds(...ids: Array<string | undefined>): string | undefined {
  const out = ids.filter((id): id is string => Boolean(id)).join(' ');
  return out || undefined;
}

export function Field({
  label,
  htmlFor,
  hint,
  info,
  error,
  required,
  children,
}: FieldProps): React.ReactElement {
  const base = React.useId();
  const hintId = hint ? `${base}-hint` : undefined;
  const errorId = error ? `${base}-error` : undefined;

  let controlId = htmlFor;
  let control: React.ReactNode = children;
  if (
    React.isValidElement<Record<string, unknown>>(children) &&
    typeof children.type === 'string'
  ) {
    const own = typeof children.props.id === 'string' ? children.props.id : undefined;
    controlId = own ?? htmlFor ?? `${base}-control`;
    const described =
      typeof children.props['aria-describedby'] === 'string'
        ? (children.props['aria-describedby'] as string)
        : undefined;
    control = React.cloneElement(children, {
      id: controlId,
      'aria-describedby': joinIds(described, hintId, errorId),
      ...(error ? { 'aria-invalid': true } : {}),
      ...(required ? { 'aria-required': true } : {}),
    });
  }

  return (
    <div className={`ds-field${error ? ' ds-field--invalid' : ''}`}>
      <div className="ds-field-labelrow">
        <label className="ds-field-label" htmlFor={controlId}>
          {label}
          {required && (
            <span className="ds-field-required" aria-hidden="true">
              {' *'}
            </span>
          )}
        </label>
        {info}
      </div>
      <div className="ds-field-control">{control}</div>
      {hint && (
        <p className="ds-field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="ds-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
