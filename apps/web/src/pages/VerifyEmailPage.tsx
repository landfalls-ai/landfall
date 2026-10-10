// Reached via the emailed confirmation link (?verifyEmail=1&token=…). Confirms the address and says so,
// then offers a way back in. Needs no session: the link's token is the credential.
import React, { useEffect, useState } from 'react';
import { Brand } from '@landfall/warroom-ui';
import { confirmEmailVerification } from '../api';

export function VerifyEmailPage({ token }: { token: string | null }): React.ReactElement {
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token ? 'working' : 'failed');
  const [message, setMessage] = useState<string>('This confirmation link is malformed. Sign in and ask for a new one.');

  useEffect(() => {
    if (!token) return;
    confirmEmailVerification(token)
      .then(() => setState('done'))
      .catch((err: unknown) => {
        setMessage(err instanceof Error ? err.message : 'This confirmation link is no longer valid. Sign in and ask for a new one.');
        setState('failed');
      });
  }, [token]);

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
            <p>
              <a href={window.location.pathname}>Back to Landfall</a>
            </p>
          </>
        )}
      </div>
    </main>
  );
}
