// Reached via the emailed reset link (?resetPassword=1&token=…). On success
// the access token is already stored (ResetPasswordConfirmForm), so a hard
// reload into a clean URL lands the user straight into the onboarding flow's
// 'create-org'/'workspace' step, same as a fresh sign-in would.
import React from 'react';
import { Brand } from '@landfall/warroom-ui';
import { ResetPasswordConfirmForm } from '../features/auth/ResetPasswordConfirmForm';

export function ResetPasswordPage({ token }: { token: string | null }): React.ReactElement {
  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      {token ? (
        <ResetPasswordConfirmForm
          token={token}
          onReset={() => window.location.replace(window.location.pathname)}
        />
      ) : (
        <div className="card">
          <h1>Link missing its token</h1>
          <p className="error">
            This reset link is malformed. Request a new one from the sign-in page.
          </p>
        </div>
      )}
    </main>
  );
}
