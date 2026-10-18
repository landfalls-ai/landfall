// ResetPasswordForm — request step (feature 037, US5). Always shows the same
// "check your email" confirmation regardless of whether the address is
// registered, matching the server's non-enumerable response.
import React, { useState } from 'react';
import { requestPasswordReset } from '../../api';

export function ResetPasswordForm({
  onBackToLogin,
}: {
  onBackToLogin: () => void;
}): React.ReactElement {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'sent'>('idle');

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setStatus('loading');
    try {
      await requestPasswordReset(email.trim());
    } finally {
      // Always show the same confirmation — the endpoint itself never
      // reveals whether the email was registered.
      setStatus('sent');
    }
  }

  if (status === 'sent') {
    return (
      <div className="card">
        <h1>Check your email</h1>
        <p className="muted">
          If <strong>{email}</strong> has an account, we sent a password-reset link. Open it on
          this device to continue.
        </p>
        <button type="button" className="link" onClick={onBackToLogin}>
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      <h1>Reset your password</h1>
      <p className="muted">Enter your email and we&apos;ll send you a reset link.</p>
      <form onSubmit={onSubmit}>
        <label htmlFor="reset-email">Email</label>
        <input
          id="reset-email"
          type="email"
          required
          autoFocus
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button type="submit" disabled={status === 'loading' || email.trim() === ''} aria-busy={status === 'loading' || undefined}>
          {status === 'loading' ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <button type="button" className="link" onClick={onBackToLogin}>
        Back to sign in
      </button>
    </div>
  );
}
