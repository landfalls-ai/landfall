import React, { useEffect, useState } from 'react';
import {
  acceptInvitation,
  setInitialPassword,
  setSession,
  type AcceptInvitationResponse,
} from '../api';
import { track } from '../analytics/client';
import { queryClient } from '../app/queryClient';
import { ContactStep } from '@landfall/org-ui';
import { InfoTip } from '@landfall/warroom-ui';
import { showContactStep } from './contactStep';

const MIN_PASSWORD_LENGTH = 12;

function inviteTokenFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') ?? params.get('invite') ?? '';
}

/** 2026-09-13: where to land after accepting — an invitation sent from a war
 * room carries that room. Only a same-origin, root-relative path is honoured
 * (never `//host`, never a scheme); anything else falls back to `/`. */
export function landingFromUrl(search: string): string {
  const raw = new URLSearchParams(search).get('returnTo') ?? '';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  return raw;
}

// specs/20261018-ui-overhaul T078: at most two screens after the link. The password
// step (only when the account has none) and the contact step (only when there is an
// organization to attach it to) come first, then the person is sent on to where the
// invitation pointed. The old "You're in!" card, which only restated that, is gone.
export function AcceptInvite(): React.ReactElement {
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AcceptInvitationResponse | null>(null);
  // 'offer' — the invited account has no password yet, show the form;
  // 'done' — a password was set (or one already existed) or the step was
  // skipped, move on to the contact step and then the destination.
  const [passwordStep, setPasswordStep] = useState<'offer' | 'saving' | 'done'>('done');
  // specs/20261017-oncall-contact-details (S1): the step after the password step.
  const [contactDone, setContactDone] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  // Captured on mount: the accept effect below strips the query string.
  const [landing] = useState(() => landingFromUrl(window.location.search));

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
        setSession(res);
        // A new membership: the cached organization list is no longer true.
        void queryClient.invalidateQueries({ queryKey: ['my-organizations'] });
        setResult(res);
        // Feature 099 added `signup.started`/`signup.completed` here, because
        // accepting an invitation IS a registration and this path recorded
        // nothing at all — which is why the funnel undercounted by ~3.5x.
        //
        // Feature 102 moved `signup.completed` to the server and left this one
        // behind, deliberately. The lesson of 099 was that per-call-site
        // tracking is only correct until someone adds another path, so the
        // durable fix is for the server to report the registration it just
        // performed. `signup.started` stays: it means "a person is attempting
        // this", which the server cannot distinguish from a request that never
        // arrived.
        if (res.created) {
          track('signup.started', { method: 'invitation' });
        }
        // An invited account starts password-less; without one, the minted
        // session is the only way in and it expires within the hour. Offer —
        // never force — setting a password now.
        setPasswordStep(res.passwordSet === false ? 'offer' : 'done');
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

  const contactShown = showContactStep({
    organizationSlug: result?.organizationSlug,
    passwordStepDone: passwordStep === 'done',
    contactStepDone: contactDone,
  });
  // Nothing is left to ask: go where the invitation pointed (the war room it was
  // sent from, or the organization).
  const redirecting = status === 'done' && passwordStep === 'done' && !contactShown;
  useEffect(() => {
    if (redirecting) window.location.replace(landing);
  }, [redirecting, landing]);

  async function onSetPassword(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!result) return;
    setPasswordError(null);
    setPasswordStep('saving');
    try {
      // 2026-10-10: `register()` used to allow this by "claiming" a password
      // onto an existing passwordless row from a bare email match — closed as
      // an account-takeover hole. `setInitialPassword` is authenticated by the
      // session `acceptInvitation` just minted (already in storage via
      // `setSession` above), which is the real proof of ownership. That
      // session stays in place either way: it is pinned to the inviting
      // organization, which is where "Open your organization" lands.
      await setInitialPassword(password);
      setPasswordStep('done');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Could not set your password');
      setPasswordStep('offer');
    }
  }

  if (status === 'loading') {
    return (
      <div className="card">
        <h1>Joining…</h1>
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

  if (passwordStep !== 'done') {
    return (
      <div className="card">
        <h1>Welcome, set your password</h1>
        <p className="muted">Sign in later as {result?.user.email}.</p>
        <form onSubmit={onSetPassword}>
          <label htmlFor="invite-password">Password</label>
          <input
            id="invite-password"
            type="password"
            required
            autoFocus
            minLength={MIN_PASSWORD_LENGTH}
            aria-describedby="invite-password-hint"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p id="invite-password-hint" className="field-hint">
            At least {MIN_PASSWORD_LENGTH} characters.
          </p>
          {passwordError && <p className="error">{passwordError}</p>}
          <button
            type="submit"
            disabled={passwordStep === 'saving' || password.length < MIN_PASSWORD_LENGTH} aria-busy={passwordStep === 'saving' || undefined}
          >
            {passwordStep === 'saving' ? 'Saving…' : 'Set password'}
          </button>
        </form>
        <button type="button" className="link" onClick={() => setPasswordStep('done')}>
          Skip for now
        </button>
      </div>
    );
  }

  if (contactShown) {
    return (
      <div className="card">
        <h1>One more thing</h1>
        <p className="muted">
          Only used if you are put on call.{' '}
          <InfoTip label="About these details">Edit later in Your settings.</InfoTip>
        </p>
        <ContactStep
          slug={result!.organizationSlug!}
          collapseOrder
          onDone={() => {
            setContactDone(true);
            // The reminder banner reads this answer; it is stale now.
            void queryClient.invalidateQueries({ queryKey: ['contact'] });
          }}
        />
      </div>
    );
  }

  // Redirecting (the effect above): a single line, not a card of news.
  return (
    <div className="card">
      <h1>{landing === '/' ? 'Opening your organization…' : 'Opening the war room…'}</h1>
    </div>
  );
}
