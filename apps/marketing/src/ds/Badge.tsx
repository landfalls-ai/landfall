import React from 'react';

/** HUD-style pixel pill — short strings only ("STORM → SHORE", "ONE CREW"). */
export function Badge({ children }: { children: React.ReactNode }): React.ReactElement {
  return <span className="lf-badge">{children}</span>;
}
