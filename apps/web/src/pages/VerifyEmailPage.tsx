// Reached via the emailed confirmation link (?verifyEmail=1&token=…). Confirms the address and says so,
// then offers a way back in. Needs no session: the link's token is the credential. When the link is no longer
// valid (used, expired, or replaced by a newer one) a signed-in person can ask for another from here.
//
// specs/20261018-ui-overhaul T078 (FR-031): one action per state. Confirmed: Continue. Failed and signed
// in: Send me a new link. Failed and signed out: Sign in. Nothing else competes with it.
import React, { useEffect, useState } from 'react';
import { Brand } from '@landfall/warroom-ui';
import { confirmEmailVerification, getAccessToken, resendEmailVerification } from '../api';

export function VerifyEmailPage({ token }: { token: string | null }): React.ReactElement {
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token ? 'working' : 'failed');
  const [message, setMessage] = useState<string>('This confirmation link is malformed. Sign in and ask for a new one.');
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [resendError, setResendError] = useState<string | null>(null);
  const signedIn = Boolean(getAccessToken());

  useEffect(() => {
    if (!token) return;
    confirmEmailVerification(token)
      .then(() => setState('done'))
      .catch((err: unknown) => {
        setMessage(err instanceof Error ? err.message : 'This confirmation link is no longer valid. Sign in and ask for a new one.');
        setState('failed');
      });
  }, [token]);

  async function onResend(): Promise<void> {
    setResend('sending');
    setResendError(null);
    try {
      await resendEmailVerification();
      setResend('sent');
    } catch (err) {
      setResendError(err instanceof Error ? err.message : 'We could not send a new link. Try again in a little while.');
      setResend('failed');
    }
  }

  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      <div className="card">
        {state === 'working' && <h1>Confirming your email address</h1>}
        {state === 'done' && (
          <>
            <h1>Email address confirmed</h1>
            <a className="button" href={window.location.pathname}>
              Continue
            </a>
          </>
        )}
        {state === 'failed' && (
          <>
            <h1>We could not confirm this address</h1>
            <p className="error">{message}</p>
            {resend === 'failed' && resendError && <p className="error">{resendError}</p>}
            {!signedIn ? (
              <a className="button" href={window.location.pathname}>
                Sign in
              </a>
            ) : resend === 'sent' ? (
              <p role="status">We sent a new link. It replaces any earlier one, so use the newest email.</p>
            ) : (
              <button type="button" className="button" onClick={() => void onResend()} disabled={resend === 'sending'}>
                {resend === 'sending' ? 'Sending' : 'Send me a new link'}
              </button>
            )}
          </>
        )}
      </div>
    </main>
  );
}
