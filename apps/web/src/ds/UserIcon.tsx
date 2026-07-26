// Feature 031 US3 — the small connected-user icon. Shows the user's derived
// initials (never a raw id/subject). Presentational + pure (no data layer) so it
// renders anywhere and is unit-testable; the container wires the current user.
// Renders nothing when there are no initials (the current user is unresolved —
// FR-018), so the chrome degrades gracefully rather than showing a placeholder.
import React from 'react';

interface UserIconProps {
  /** Derived initials, e.g. "AL". Empty ⇒ the icon is hidden. */
  initials: string;
  /** Resolved human name for the tooltip/label (never a raw id). */
  name?: string;
  onClick?: () => void;
}

export function UserIcon({ initials, name, onClick }: UserIconProps): React.ReactElement | null {
  if (!initials) return null;
  const label = name ? `Open profile settings (${name})` : 'Open profile settings';
  return (
    <button
      type="button"
      className="ds-usericon"
      onClick={onClick}
      title={name ? `Signed in as ${name}` : 'Your profile'}
      aria-label={label}
    >
      {initials}
    </button>
  );
}
