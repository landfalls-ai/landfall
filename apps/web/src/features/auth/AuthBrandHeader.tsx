// AuthBrandHeader.tsx: the header of the sign-in pages (sign-in, SSO, CLI hand-off).
//
// Just the wordmark. The pixel art and the animation that used to sit here
// are gone so these pages match the quiet product (2026-10-18). The form below
// never depends on this component.
import React from 'react';

export function AuthBrandHeader(): React.ReactElement {
  return (
    <div className="auth-brand-header">
      <span className="auth-brand-wordmark">Landfall</span>
    </div>
  );
}
