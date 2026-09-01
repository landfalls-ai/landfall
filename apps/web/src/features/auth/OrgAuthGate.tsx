// OrgAuthGate.tsx — feature 045, US1 / FR-004.
//
// The screen that renders EXACTLY what the branch resolver said and nothing
// else. Its one job is to not improvise.
//
// ── The rule ──────────────────────────────────────────────────────────────
// FR-004: no credential input belonging to a branch the resolver did not offer.
// So the password form is rendered if and only if `methods` contains
// `password`, and the redirecting branches render a destination and no field.
// There is no "or sign in with a password instead" escape hatch anywhere in
// this file — that link is precisely what made an internal organization
// authenticate by password while nominally being on Keycloak.
//
// ── The hardest case, and the one to read carefully ───────────────────────
// `methods: []`. The organization has NO usable authentication branch — most
// likely it is marked internal in an environment with no Keycloak, or its
// provider is broken while it requires SSO.
//
// FR-006 resolved this: there is no self-service break-glass. Recovery is
// operator-assisted. So this state shows a plain sentence and a support
// pointer, and it shows **no password affordance and no recovery link** — not
// a disabled one, not a hidden one, none. Offering a password field that cannot
// work would be worse than saying nothing: it invites people to believe the
// problem is their memory.
//
// ⚠️ This is a recorded deviation from feature 043's FR-043/SC-009, which call
// owner break-glass "undisableable" and require an org to be recoverable
// "without operator intervention". It is acceptable only while Landfall is
// pre-customer. See spec.md FR-006 for the exact condition that ends that.

import React, { useEffect, useState } from 'react';
import { getOrgAuthMethods, type OrgAuthMethodView, type VerifyResponse } from '../../api';
import { Button } from '@landfall/warroom-ui';
import { LoginForm } from './LoginForm';

interface OrgAuthGateProps {
  slug: string;
  /** How the person got here — used for the "not this organization?" way back. */
  onChangeOrganization: () => void;
  onSignedIn: (result: VerifyResponse) => void;
  onForgotPassword: () => void;
  onSwitchToRegister: () => void;
}

export type OrgAuthState =
  | { status: 'loading' }
  | { status: 'ready'; methods: OrgAuthMethodView[] }
  | { status: 'error' };

/**
 * The fetching wrapper. Its only job is to resolve the branch and hand it to
 * the pure screen below.
 *
 * ALWAYS resolved fresh from the server, on every entry to this screen, and
 * never read from storage or from a previous answer (FR-005, SC-009): an
 * organization that has enabled SSO since the last visit must not get a
 * password form out of a stale copy.
 */
export function OrgAuthGate(props: OrgAuthGateProps): React.ReactElement {
  const { slug } = props;
  const [state, setState] = useState<OrgAuthState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    getOrgAuthMethods(slug)
      .then((view) => {
        if (!cancelled) setState({ status: 'ready', methods: view.methods });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  return <OrgAuthScreen {...props} state={state} />;
}

/**
 * The screen itself — pure in its props, so the FR-004 property ("no credential
 * input belonging to a branch the resolver did not offer") can be asserted by
 * rendering it directly for each branch, with no network and no effects.
 */
export function OrgAuthScreen({
  slug,
  state,
  onChangeOrganization,
  onSignedIn,
  onForgotPassword,
  onSwitchToRegister,
}: OrgAuthGateProps & { state: OrgAuthState }): React.ReactElement {
  const back = (
    <button type="button" className="link" onClick={onChangeOrganization}>
      Not {slug}? Choose a different organization
    </button>
  );

  if (state.status === 'loading') {
    return (
      <div className="card">
        <p className="muted">Checking how {slug} signs in…</p>
      </div>
    );
  }

  if (state.status === 'error') {
    // A network/server failure is NOT the fail-closed state and must not be
    // presented as one: nothing is known about this organization's posture, so
    // offering any credential field here would be inventing an answer.
    return (
      <div className="card">
        <h1>Couldn&apos;t reach the sign-in service</h1>
        <p className="muted">Check your connection and try again.</p>
        {back}
      </div>
    );
  }

  const redirect = state.methods.find((m) => m.kind === 'sso' || m.kind === 'keycloak');
  const password = state.methods.some((m) => m.kind === 'password');

  // FAIL CLOSED (FR-003, SC-004). No password affordance. No recovery link.
  if (state.methods.length === 0) {
    return (
      <div className="card">
        <h1>Sign-in unavailable</h1>
        <p className="muted">
          Sign-in isn&apos;t available for {slug} right now. Please contact support — this needs an
          administrator to put right, and there is nothing you can do from here.
        </p>
        {back}
      </div>
    );
  }

  // A redirecting branch takes precedence over the password form when both are
  // offered: the organization has a provider and that is the path it wants
  // people on. The password form is still reachable below when it was offered —
  // an org with `sso_required = false` genuinely allows both.
  if (redirect && !password) {
    return (
      <div className="card">
        <h1>Continue to sign in</h1>
        <p className="muted">
          {slug} uses {redirect.kind === 'keycloak' ? 'Landfall staff sign-in' : 'single sign-on'}.
        </p>
        {/* No password field is rendered anywhere in this branch (FR-004, SC-001). */}
        <Button onClick={() => window.location.assign(redirect.startUrl)}>Continue</Button>
        {back}
      </div>
    );
  }

  return (
    <>
      {redirect && (
        <div className="card">
          <p className="muted">{slug} supports single sign-on.</p>
          <Button variant="outline" onClick={() => window.location.assign(redirect.startUrl)}>
            Continue with single sign-on
          </Button>
        </div>
      )}
      <LoginForm
        orgSlug={slug}
        onSignedIn={onSignedIn}
        onSwitchToRegister={onSwitchToRegister}
        onForgotPassword={onForgotPassword}
      />
      <div className="card">{back}</div>
    </>
  );
}
