// ResetPasswordConfirmForm — confirm step (feature 037, US5). Reached via the
// emailed link (?resetPassword=1&token=…); sets a new password and signs in
// immediately on success.
import React, { useState } from 'react';
import { confirmPasswordReset, setSession, type VerifyResponse } from '../../api';

const MIN_PASSWORD_LENGTH = 12;

export function ResetPasswordConfirmForm({
  token,
  onReset,
}: {
  token: string;
  onReset: (result: VerifyResponse) => void;
}): React.ReactElement {
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      const result = await confirmPasswordReset(token, password);
      setSession(result);
      window.history.replaceState(null, '', window.location.pathname);
      onReset(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Link expired or already used');
      setStatus('idle');
    }
  }

  return (
    <div className="card">
      <h1>Set a new password</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="new-password">New password</label>
        <input
          id="new-password"
          type="password"
          required
          autoFocus
          minLength={MIN_PASSWORD_LENGTH}
          placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <button
          type="submit"
          disabled={status === 'loading' || password.length < MIN_PASSWORD_LENGTH}
          aria-busy={status === 'loading' || undefined}
        >
          {status === 'loading' ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    </div>
  );
}
