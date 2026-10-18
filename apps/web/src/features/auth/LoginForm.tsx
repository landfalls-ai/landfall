// Native email+password sign-in (feature 037, US2) — the default entry point,
// replacing the old magic-link request form.
//
// Feature 043 adds domain-routed SSO continuation. It is deliberately layered
// ON TOP of the password form rather than replacing it: the person types their
// email as they always did, and only if that domain has been PROVEN to belong
// to an organization with an active provider are they offered the redirect.
// The password field stays available throughout — an organization owner's
// break-glass path (FR-043) and every non-SSO organization depend on it.
import React, { useState } from 'react';
import { discoverIdp, login, setSession, type VerifyResponse } from '../../api';
import { SsoContinue } from './SsoContinue';

interface LoginFormProps {
  onSignedIn: (result: VerifyResponse) => void;
  onSwitchToRegister: () => void;
  onForgotPassword: () => void;
  /**
   * Feature 045: the organization the person already chose on the org-first
   * screen. When set, two things follow — the email-blur SSO probe is skipped
   * (the branch is already known, resolved server-side, and this form is only
   * rendered when it includes password), and the slug is sent with the
   * credentials so the minted session is PINNED to that organization (FR-023).
   */
  orgSlug?: string;
}

export function LoginForm({
  onSignedIn,
  onSwitchToRegister,
  onForgotPassword,
  orgSlug,
}: LoginFormProps): React.ReactElement {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [sso, setSso] = useState<{ redirectUrl: string; providerDisplayName?: string } | null>(
    null,
  );

  /**
   * Ask the server whether this email's domain routes to an organization's own
   * provider. Best-effort in the strictest sense: ANY failure — the endpoint
   * being rate-limited, the feature being switched off, the network being
   * flaky — falls through to the password form. Discovery is a convenience,
   * and a convenience must never be able to block a sign-in.
   */
  async function onEmailBlur(): Promise<void> {
    const value = email.trim();
    // Feature 045: on the org-first path the branch has already been decided,
    // server-side, for a NAMED organization. Domain guessing from an email is
    // strictly less reliable than that, and running it here could offer a
    // redirect belonging to a different organization than the one the person
    // chose. So it does not run at all.
    if (orgSlug) return;
    if (!value.includes('@') || sso) return;
    try {
      const result = await discoverIdp(value);
      if (result.method === 'sso' && result.redirectUrl) {
        setSso({
          redirectUrl: result.redirectUrl,
          providerDisplayName: result.providerDisplayName,
        });
      }
    } catch {
      /* fall through to the password form */
    }
  }

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      const result = await login(email.trim(), password, orgSlug);
      setSession(result);
      onSignedIn(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('idle');
    }
  }

  if (sso) {
    return (
      <SsoContinue
        providerDisplayName={sso.providerDisplayName}
        redirectUrl={sso.redirectUrl}
        onUsePassword={() => setSso(null)}
      />
    );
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
          onBlur={() => void onEmailBlur()}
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
        <button
          type="submit"
          disabled={status === 'loading' || !email.trim() || !password}
          aria-busy={status === 'loading' || undefined}
        >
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
