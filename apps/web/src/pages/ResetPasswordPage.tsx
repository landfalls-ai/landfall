// Reached via the emailed reset link (?resetPassword=1&token=…). On success
// the access token is already stored (ResetPasswordConfirmForm), so a hard
// reload into a clean URL lands the user straight into the onboarding flow's
// 'create-org'/'workspace' step, same as a fresh sign-in would.
//
// specs/20261018-ui-overhaul T078 (FR-031): a dead end offers its way out. A
// link with no token, or one that failed, shows "Request a new link", which
// opens the request form right here instead of telling the person to find the
// sign-in page.
import React, { useState } from 'react';
import { Brand } from '@landfall/warroom-ui';
import { ResetPasswordConfirmForm } from '../features/auth/ResetPasswordConfirmForm';
import { ResetPasswordForm } from '../features/auth/ResetPasswordForm';

export function ResetPasswordPage({ token }: { token: string | null }): React.ReactElement {
  const [requesting, setRequesting] = useState(false);
  const toSignIn = (): void => window.location.replace(window.location.pathname);
  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      {requesting ? (
        <ResetPasswordForm onBackToLogin={toSignIn} />
      ) : token ? (
        <ResetPasswordConfirmForm
          token={token}
          onReset={toSignIn}
          onRequestNewLink={() => setRequesting(true)}
        />
      ) : (
        <div className="card">
          <h1>Link missing its token</h1>
          <p className="error">This reset link is malformed.</p>
          <button type="button" className="button" onClick={() => setRequesting(true)}>
            Request a new link
          </button>
        </div>
      )}
    </main>
  );
}
