import React from 'react';

/** The Landfall wordmark — display 800 with an accent-colored trailing dot. */
export function Brand({ size }: { size?: number }): React.ReactElement {
  return (
    <span className="ds-brand" style={size ? { fontSize: size } : undefined}>
      Landfall<span className="ds-brand-dot">.</span>
    </span>
  );
}
