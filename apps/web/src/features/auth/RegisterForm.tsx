// Native email+password registration (feature 037, US1) — immediately signs
// the new user in, no email round-trip required.
import React, { useEffect, useState } from 'react';
import { register, setAccessToken, type VerifyResponse } from '../../api';
import { track } from '../../analytics/client';

const MIN_PASSWORD_LENGTH = 12;

interface RegisterFormProps {
  onRegistered: (result: VerifyResponse) => void;
  onSwitchToLogin: () => void;
}

export function RegisterForm({
  onRegistered,
  onSwitchToLogin,
}: RegisterFormProps): React.ReactElement {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);

  // "The registration form is opened" (data-model.md §2) — once per mount.
  useEffect(() => {
    track('signup.started', { method: 'password' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      const result = await register(email.trim(), password);
      setAccessToken(result.accessToken);
      track('signup.completed', { method: 'password' });
      onRegistered(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('idle');
    }
  }

  return (
    <div className="card">
      <h1>Create your Landfall account</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="register-email">Email</label>
        <input
          id="register-email"
          type="email"
          required
          autoFocus
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label htmlFor="register-password">Password</label>
        <input
          id="register-password"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <button
          type="submit"
          disabled={status === 'loading' || !email.trim() || password.length < MIN_PASSWORD_LENGTH}
        >
          {status === 'loading' ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <button type="button" className="link" onClick={onSwitchToLogin}>
        Already have an account? Sign in
      </button>
    </div>
  );
}
