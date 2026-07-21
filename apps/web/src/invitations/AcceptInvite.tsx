import React, { useEffect, useState } from 'react';
import {
  acceptInvitation,
  setAccessToken,
  type AcceptInvitationResponse,
} from '../api';

function inviteTokenFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') ?? params.get('invite') ?? '';
}

export function AcceptInvite(): React.ReactElement {
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AcceptInvitationResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    const token = inviteTokenFromUrl();
    if (!token) {
      setStatus('error');
      setError('This invitation link is missing its token.');
      return;
    }
    async function run(): Promise<void> {
      try {
        const res = await acceptInvitation(token);
        if (cancelled) {
          return;
        }
        setAccessToken(res.accessToken);
        setResult(res);
        setStatus('done');
        // Drop the token from the URL so a refresh doesn't re-accept.
        window.history.replaceState(null, '', window.location.pathname);
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setError(err instanceof Error ? err.message : 'Could not accept invitation');
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === 'loading') {
    return (
      <div className="card">
        <h1>Joining…</h1>
        <p className="muted">Accepting your invitation.</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="card">
        <h1>Invitation problem</h1>
        <p className="error">{error}</p>
        <a className="link" href="/">
          Go to sign in
        </a>
      </div>
    );
  }

  const orgCount = result?.memberships.length ?? 0;
  return (
    <div className="card">
      <h1>You&apos;re in!</h1>
      <p className="muted">
        {orgCount === 1
          ? "You've joined the workspace. Welcome aboard."
          : orgCount > 1
            ? `You've joined ${orgCount} workspaces. Welcome aboard.`
            : "You've accepted the invitation. Welcome aboard."}
      </p>
      <a className="button" href="/">
        Go to workspace
      </a>
    </div>
  );
}
