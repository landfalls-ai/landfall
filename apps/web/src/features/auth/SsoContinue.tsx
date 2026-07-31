// SsoContinue — feature 043, task T053.
//
// Shown when the generic sign-in page discovers that the typed email's domain
// belongs to an organization with an active identity provider.
//
// ── The disclosure boundary, made concrete in the copy ────────────────────
// The server tells us the PROVIDER's display name ("Okta") and nothing else.
// It deliberately does not tell us the organization's name or slug, because
// anyone who can guess an email could otherwise learn which company a person
// works for and that they use Landfall. So this component has no organization
// name to render even if a future change wanted one — and the copy is written
// around the provider, not around the company.

import React from 'react';

interface SsoContinueProps {
  /** The provider's product name, e.g. "Okta". Never an organization name. */
  providerDisplayName: string | undefined;
  /** Where to send the browser to begin the sign-in. */
  redirectUrl: string;
  /** Return to the password form — SSO is a convenience, not a trap. */
  onUsePassword: () => void;
}

export function SsoContinue({
  providerDisplayName,
  redirectUrl,
  onUsePassword,
}: SsoContinueProps): React.ReactElement {
  const provider = providerDisplayName ?? 'your identity provider';

  return (
    <div className="card">
      <h1>Continue with {provider}</h1>
      <p>
        Your organization signs in through {provider}. You&apos;ll be sent there to authenticate,
        then brought straight back.
      </p>
      <button
        type="button"
        onClick={() => {
          window.location.href = redirectUrl;
        }}
      >
        Continue to {provider}
      </button>
      {/* Never a dead end: if the redirect fails, or the person has a password
          path (an owner's break-glass, or an org that has not required SSO),
          they can still get in. */}
      <button type="button" className="link" onClick={onUsePassword}>
        Use a password instead
      </button>
    </div>
  );
}
