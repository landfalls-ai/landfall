import React, { useEffect, useState } from 'react';
import { setAccessToken, verifyToken } from '../api';

interface VerifyProps {
  token: string;
  onVerified: () => void;
}

export function Verify({ token, onVerified }: VerifyProps): React.ReactElement {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function run(): Promise<void> {
      try {
        const result = await verifyToken(token);
        if (cancelled) {
          return;
        }
        setAccessToken(result.accessToken);
        // Remove the token from the URL so a refresh doesn't re-verify.
        window.history.replaceState(null, '', window.location.pathname);
        onVerified();
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Verification failed');
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [token, onVerified]);

  return (
    <div className="card">
      {error ? (
        <>
          <h1>Link expired</h1>
          <p className="error">{error}</p>
          <a className="link" href={window.location.pathname}>
            Back to sign in
          </a>
        </>
      ) : (
        <>
          <h1>Signing you in…</h1>
          <p className="muted">Verifying your magic link.</p>
        </>
      )}
    </div>
  );
}
