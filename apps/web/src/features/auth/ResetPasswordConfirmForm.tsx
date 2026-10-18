// ResetPasswordConfirmForm — confirm step (feature 037, US5). Reached via the
// emailed link (?resetPassword=1&token=…); sets a new password and signs in
// immediately on success.
import React, { useState } from 'react';
import { confirmPasswordReset, setSession, type VerifyResponse } from '../../api';

const MIN_PASSWORD_LENGTH = 12;

export function ResetPasswordConfirmForm({
  token,
  onReset,
  onRequestNewLink,
}: {
  token: string;
  onReset: (result: VerifyResponse) => void;
  /** specs/20261018-ui-overhaul T078: where a failed attempt goes next. */
  onRequestNewLink?: () => void;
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
          autoComplete="new-password"
          aria-describedby="new-password-hint"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {/* A visible hint, not a placeholder: a placeholder is gone the moment
            someone types, which is when the rule matters (as on the register form). */}
        <p id="new-password-hint" className="field-hint">
          At least {MIN_PASSWORD_LENGTH} characters.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={status === 'loading' || password.length < MIN_PASSWORD_LENGTH}
          aria-busy={status === 'loading' || undefined}
        >
          {status === 'loading' ? 'Saving…' : 'Set new password'}
        </button>
      </form>
      {/* A failed attempt is usually a spent or replaced link: one way forward. */}
      {error && onRequestNewLink && (
        <div className="auth-footer">
          <button type="button" className="link" onClick={onRequestNewLink}>
            Request a new link
          </button>
        </div>
      )}
    </div>
  );
}
