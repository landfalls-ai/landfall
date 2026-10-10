// Reached via the emailed confirmation link (?verifyEmail=1&token=…). Confirms the address and says so,
// then offers a way back in. Needs no session: the link's token is the credential. When the link is no longer
// valid (used, expired, or replaced by a newer one) a signed-in person can ask for another from here.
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
            <p>The AI investigators are now available in your incidents.</p>
            <p>
              <a href={window.location.pathname}>Continue to Landfall</a>
            </p>
          </>
        )}
        {state === 'failed' && (
          <>
            <h1>We could not confirm this address</h1>
            <p className="error">{message}</p>
            {signedIn ? (
              <>
                {resend === 'sent' ? (
                  <p>We sent a new link. It replaces any earlier one, so use the newest email.</p>
                ) : (
                  <p>
                    <button type="button" onClick={() => void onResend()} disabled={resend === 'sending'}>
                      {resend === 'sending' ? 'Sending' : 'Send me a new link'}
                    </button>
                  </p>
                )}
                {resend === 'failed' && resendError && <p className="error">{resendError}</p>}
              </>
            ) : (
              <p>Sign in, and you can ask for a new link from here.</p>
            )}
            <p>
              <a href={window.location.pathname}>Back to Landfall</a>
            </p>
          </>
        )}
      </div>
    </main>
  );
}
