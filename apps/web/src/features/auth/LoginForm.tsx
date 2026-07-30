// Native email+password sign-in (feature 037, US2) — the default entry point,
// replacing the old magic-link request form.
import React, { useState } from 'react';
import { login, setAccessToken, type VerifyResponse } from '../../api';

interface LoginFormProps {
  onSignedIn: (result: VerifyResponse) => void;
  onSwitchToRegister: () => void;
  onForgotPassword: () => void;
}

export function LoginForm({
  onSignedIn,
  onSwitchToRegister,
  onForgotPassword,
}: LoginFormProps): React.ReactElement {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      const result = await login(email.trim(), password);
      setAccessToken(result.accessToken);
      onSignedIn(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('idle');
    }
  }

  return (
    <div className="card">
      <h1>Sign in to Landfall</h1>
      <form onSubmit={onSubmit}>
        <label htmlFor="login-email">Email</label>
        <input
          id="login-email"
          type="email"
          required
          autoFocus
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label htmlFor="login-password">Password</label>
        <input
          id="login-password"
          type="password"
          required
          placeholder="••••••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={status === 'loading' || !email.trim() || !password}>
          {status === 'loading' ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <button type="button" className="link" onClick={onForgotPassword}>
        Forgot your password?
      </button>
      <button type="button" className="link" onClick={onSwitchToRegister}>
        Don&apos;t have an account? Create one
      </button>
    </div>
  );
}
