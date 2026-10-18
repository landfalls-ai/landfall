// AuthResult.tsx: the status ring and the key/value table the sign-in stage
// shows under a result heading (styles.css, "The sign-in stage").
import React from 'react';

export function AuthStatus(): React.ReactElement {
  return (
    <div className="auth-status" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
        <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function AuthDetails({
  rows,
}: {
  rows: ReadonlyArray<readonly [label: string, value: string]>;
}): React.ReactElement {
  return (
    <dl className="auth-details">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
