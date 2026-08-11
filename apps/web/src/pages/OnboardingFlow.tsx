// The onboarding state machine: signin → select-org|create-org → (org
// dashboard, outside this app). Extracted from App.tsx so the route switch
// stays hookless. The former 'verify' step (magic-link) was retired with
// feature 037 — native register/login is now the only sign-in path handled
// here. The former 'workspace' step was retired with feature 048 (below).
//
// ── FEATURE 045 CHANGED THE ENTRY, AND THE PRECEDENCE ─────────────────────
//
// 1. SIGNED OUT, the first question is now "which organization?" (`OrgPicker`),
//    and only then "which credential?" (`OrgAuthGate`) — chosen by the server's
//    branch resolver, never guessed here.
//
// 2. SIGNED IN, the picker is not shown AT ALL (FR-023). A valid session is
//    already pinned to one organization, so it IS the answer to "which
//    organization", and the person lands there with no interaction (SC-007).
//
// 3. That destination comes from `GET /me` → `sessionOrganization`, and from
//    NOTHING ELSE. The old `landfall.lastOrgSlug` localStorage cache is gone:
//    letting browser storage place an authenticated person is precisely what
//    FR-023 forbids. The recall list that survives is offered only to
//    signed-OUT people, on the picker.
//
// 4. Any failure to establish who/where the caller is — expired, revoked, an
//    organization they can no longer reach — falls back to the picker rather
//    than an error page (FR-026, SC-015). Losing one organization must not
//    strand someone who still belongs to others.
//
// An UNPINNED legacy session (issued before this feature, or by a sign-in that
// named no organization) still has no organization of its own, so the old
// membership-based resolution is kept for exactly that case.
//
// ── FEATURE 048 ADDED ONE MORE ENTRY, AHEAD OF ALL OF THE ABOVE ───────────
//
// The marketing site's "Create your organization" CTAs and its "Sign in" CTA
// used to both land here on the bare org-first picker — a first-time visitor
// who clicked "create" was asked to name an organization they don't have.
// The CTA now appends `?start=create`, and a signed-OUT visitor who arrives
// with it skips the picker entirely and opens `RegisterForm` directly
// (`authMode` initialises to `'register'` instead of `'login'`). This is
// read once, on mount, exactly like `signInNotice()` below — never written
// back to the URL or storage, so it decides nothing about a SIGNED-IN
// person's destination (step 2 above still owns that entirely).
//
// FEATURE 048 ALSO REMOVED THE 'workspace' STEP. Creating an organization used
// to land on an intermediate "Your workspace is ready" screen with an "Open
// org dashboard" button — a second click to reach the place the person was
// already headed — stacked with SSO/billing/guest-join admin cards that have
// no business in front of someone ninety seconds into the product with no
// team yet. Those settings surfaces live in Settings now; org creation
// navigates straight to `href.org(slug)` instead.
import React, { useEffect, useState } from 'react';
import { getAccessToken, clearAccessToken, getMe, getMyOrganizations, type MyOrganization } from '../api';
import { href } from '../app/routes';
import { Brand } from '../ds';
import { AuthBrandHeader } from '../features/auth/AuthBrandHeader';
import { LoginForm } from '../features/auth/LoginForm';
import { rememberOrg } from '../features/auth/orgRecall';
import { safeReturnTo } from './returnTo';
import { RegisterForm } from '../features/auth/RegisterForm';
import { ResetPasswordForm } from '../features/auth/ResetPasswordForm';
import { CreateOrg } from '../onboarding/CreateOrg';
import { SelectOrganization } from '../onboarding/SelectOrganization';
import { track } from '../analytics/client';

type Step = 'loading' | 'signin' | 'select-org' | 'create-org';

// Feature 038's `onboarding.*` funnel steps map onto THIS state machine's own
// steps (there is no separate multi-step "wizard" UI here — 'create-org' IS
// the onboarding sequence a freshly-registered caller walks through; it ends
// by leaving the app entirely for the org dashboard, not by rendering a
// second local step). 'select-org' is a branch, not a step of the sequence,
// so it is deliberately excluded from `STEP_INDEX`.
const STEP_INDEX: Partial<Record<Step, number>> = { 'create-org': 1 };
const TOTAL_ONBOARDING_STEPS = 1;

/** A sign-in round trip that came back unhappy lands with `?signin=unavailable`. */
function signInNotice(): string | null {
  try {
    return new URLSearchParams(window.location.search).get('signin') === 'unavailable'
      ? 'That sign-in didn’t complete. Please try again.'
      : null;
  } catch {
    return null;
  }
}

/**
 * The marketing site's "Create your organization" CTAs append `?start=create`
 * (feature 048) so a first-time visitor skips the org-first picker and lands
 * directly on account creation, instead of being asked to name an
 * organization they don't have yet. Read the same way `signInNotice` reads
 * its own query param — directly off `window.location.search`, never through
 * the router (this file must not depend on `app/routes.ts`).
 */
function startIntent(): 'register' | null {
  try {
    return new URLSearchParams(window.location.search).get('start') === 'create' ? 'register' : null;
  } catch {
    return null;
  }
}

export function OnboardingFlow(): React.ReactElement {
  const [step, setStep] = useState<Step>(() => (getAccessToken() ? 'loading' : 'signin'));
  const [organizations, setOrganizations] = useState<MyOrganization[]>([]);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>(
    () => startIntent() ?? 'login',
  );
  const [notice] = useState<string | null>(() => signInNotice());

  useEffect(() => {
    const index = STEP_INDEX[step];
    if (index !== undefined) {
      track('onboarding.step_viewed', { step, index });
    }
  }, [step]);

  /** Enter that org's dashboard. */
  function enterOrganization(slug: string, displayName?: string): void {
    // Recorded ONLY here, on an authenticated entry, and only ever with a name
    // that came from `GET /me` — the anonymous branch lookup returns none
    // (FR-008/FR-012). This list is offered to signed-OUT people on the picker
    // and is consulted for nothing else.
    if (displayName) rememberOrg(slug, displayName);
    // Honour the deep link they originally asked for, when it belongs to the
    // organization they just entered; otherwise the dashboard.
    window.location.href =
      safeReturnTo(slug, window.location.search, window.location.origin) ?? href.org(slug);
  }

  /**
   * Where does this signed-in caller belong?
   *
   * FR-023's precedence, in order:
   *   1. THE SESSION. If it is pinned, that organization is the answer and
   *      there is nothing to infer. No picker, no prompt (SC-007).
   *   2. Otherwise it is an unpinned legacy session, which genuinely spans
   *      every organization its owner belongs to, so memberships decide.
   *   3. Any failure ⇒ the picker, never an error page (FR-026, SC-015).
   *
   * Browser storage appears nowhere in this function, and that is the point.
   */
  async function resolveDestination(): Promise<void> {
    let sessionOrg: { slug: string; name: string } | null | undefined;
    try {
      sessionOrg = (await getMe()).sessionOrganization;
    } catch {
      // Expired, revoked, or an organization this person can no longer reach.
      clearAccessToken();
      setStep('signin');
      return;
    }

    if (sessionOrg) {
      track('onboarding.skipped', { steps_completed: 0 });
      enterOrganization(sessionOrg.slug, sessionOrg.name);
      return;
    }

    let orgs: MyOrganization[];
    try {
      orgs = await getMyOrganizations();
    } catch {
      clearAccessToken();
      setStep('signin');
      return;
    }

    if (orgs.length === 1) {
      track('onboarding.skipped', { steps_completed: 0 });
      enterOrganization(orgs[0].slug, orgs[0].name);
      return;
    }
    if (orgs.length === 0) {
      setStep('create-org');
      return;
    }
    setOrganizations(orgs);
    setStep('select-org');
  }

  useEffect(() => {
    if (step === 'loading') {
      void resolveDestination();
    }
    // Only run on mount — subsequent calls happen explicitly from the
    // sign-in/register success handlers below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function renderStep(): React.ReactElement {
    switch (step) {
      case 'loading':
        return (
          <div className="card">
            <p className="muted">Loading your organizations…</p>
          </div>
        );
      case 'select-org':
        return (
          <SelectOrganization
            organizations={organizations}
            onSelect={(slug) =>
              enterOrganization(slug, organizations.find((o) => o.slug === slug)?.name)
            }
            onCreateNew={() => setStep('create-org')}
          />
        );
      case 'create-org':
        return (
          <CreateOrg
            onCreated={(created) => {
              // Recorded on creation, same as before 048 — there is no longer
              // a separate "workspace ready" step to land on afterwards, so
              // this is also where the sequence completes.
              if (created.slug) rememberOrg(created.slug, created.name);
              track('onboarding.step_completed', { step: 'create-org', index: 1 });
              track('onboarding.completed', { steps_completed: TOTAL_ONBOARDING_STEPS });
              window.location.href = href.org(created.slug);
            }}
          />
        );
      case 'signin':
      default:
        if (authMode === 'register') {
          return (
            <RegisterForm
              onRegistered={() => {
                setStep('loading');
                void resolveDestination();
              }}
              onSwitchToLogin={() => setAuthMode('login')}
            />
          );
        }
        if (authMode === 'reset') {
          return <ResetPasswordForm onBackToLogin={() => setAuthMode('login')} />;
        }

        // ── CREDENTIAL FIRST ──────────────────────────────────────────────
        // Feature 045 asked "which organization?" BEFORE any credential, so
        // that a tenant-OIDC organization could be redirected to its own
        // provider without ever showing a password box. In practice that put a
        // step in front of every single sign-in to serve a minority of them,
        // and the overwhelmingly common case — one person, one organization —
        // was made to name the organization they were about to be put in
        // anyway.
        //
        // So sign-in is now one screen: email + password. Nothing is lost for
        // SSO, because `LoginForm` probes the typed email's DOMAIN and offers
        // the provider redirect when (and only when) that domain is PROVEN to
        // belong to an organization with an active provider — the same
        // server-side answer, reached without an extra step. And nothing is
        // lost for placement, because `login` now pins the session to the
        // caller's organization when they belong to exactly one, so
        // `resolveDestination` above lands them in it with no picker.
        if (notice) {
          // A failed/cancelled provider round trip still needs somewhere to say
          // so; it used to land on the picker.
          return (
            <>
              <div className="card">
                <p className="error">{notice}</p>
              </div>
              <LoginForm
                onSignedIn={() => {
                  setStep('loading');
                  void resolveDestination();
                }}
                onSwitchToRegister={() => setAuthMode('register')}
                onForgotPassword={() => setAuthMode('reset')}
              />
            </>
          );
        }
        return (
          <LoginForm
            onSignedIn={() => {
              setStep('loading');
              void resolveDestination();
            }}
            onSwitchToRegister={() => setAuthMode('register')}
            onForgotPassword={() => setAuthMode('reset')}
          />
        );
    }
  }

  // Feature 102, User Story 5 (FR-017): Beacon + the storm-to-shore animation
  // crown the actual sign-in surfaces — the org-first picker (`select-org`)
  // and the password/SSO form (`signin`) — and nowhere else in this wizard.
  // `create-org`/`workspace`-shaped steps keep the plain wordmark; someone
  // already signed in and setting up an organization is past the "arriving"
  // moment this header is for.
  const isSignInStep = step === 'signin' || step === 'select-org';

  return (
    <main className="app">
      {isSignInStep ? (
        <AuthBrandHeader />
      ) : (
        <div className="brand">
          <Brand size={22} />
        </div>
      )}
      {renderStep()}
    </main>
  );
}
