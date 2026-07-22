import React, { useState } from 'react';
import { requestMagicLink } from '../api';

export function SignIn(): React.ReactElement {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      await requestMagicLink(email.trim());
      setStatus('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('idle');
    }
  }

  if (status === 'sent') {
    return (
      <div className="card">
        <h1>Check your email</h1>
        <p className="muted">
          We sent a magic link to <strong>{email}</strong>. Open it on this
          device to continue.
        </p>
        <button
          type="button"
          className="link"
          onClick={() => {
            setStatus('idle');
            setEmail('');
          }}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      <h1>Sign in to Landfall</h1>
      <p className="muted">Enter your email and we&apos;ll send you a magic link.</p>
      <form onSubmit={onSubmit}>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          required
          autoFocus
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={status === 'loading' || email.trim() === ''}>
          {status === 'loading' ? 'Sending…' : 'Send magic link'}
        </button>
      </form>
    </div>
  );
}
