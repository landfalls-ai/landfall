// The onboarding state machine: signin → select-org|create-org → workspace.
// Extracted from App.tsx so the route switch stays hookless. The former
// 'verify' step (magic-link) was retired with feature 037 — native
// register/login is now the only sign-in path handled here.
//
// Feature 037 (follow-up): a signed-in caller — freshly registered/logged
// in, or returning with a still-valid session — is no longer *always*
// funneled into "create a new organization". Their existing memberships
// (GET /me/organizations) are checked first: a returning user with orgs
// lands directly back in the last one they used (cached in localStorage), a
// user with exactly one org enters it automatically, and a user with
// several picks from a list (SelectOrganization) — "create a new
// organization" is now an option alongside joining one you already belong
// to, not the only path.
import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  getAccessToken,
  clearAccessToken,
  getCachedOrgSlug,
  setCachedOrgSlug,
  getMyOrganizations,
  getDemoStatus,
  type MyOrganization,
  type Organization,
} from '../api';
import { href } from '../app/routes';
import { Brand } from '../ds';
import { LoginForm } from '../features/auth/LoginForm';
import { RegisterForm } from '../features/auth/RegisterForm';
import { ResetPasswordForm } from '../features/auth/ResetPasswordForm';
import { CreateOrg } from '../onboarding/CreateOrg';
import { SelectOrganization } from '../onboarding/SelectOrganization';
import { Invitations } from '../members/Invitations';
import { SsoConfig } from '../admin/SsoConfig';
import { GuestJoinConfig } from '../admin/GuestJoinConfig';
import { AdmissionPolicyConfig } from '../admin/AdmissionPolicyConfig';
import { Billing } from '../billing/Billing';
import { LiveIncident } from '../incidents/LiveIncident';
import { track } from '../analytics/client';

type Step = 'loading' | 'signin' | 'select-org' | 'create-org' | 'workspace';

// Feature 038's `onboarding.*` funnel steps map onto THIS state machine's own
// steps (there is no separate multi-step "wizard" UI here — 'create-org' and
// 'workspace' ARE the onboarding sequence a freshly-registered caller walks
// through). 'select-org' is a branch, not a step of the sequence, so it is
// deliberately excluded from `STEP_INDEX`.
const STEP_INDEX: Partial<Record<Step, number>> = { 'create-org': 1, workspace: 2 };
const TOTAL_ONBOARDING_STEPS = 2;

export function OnboardingFlow(): React.ReactElement {
  const [step, setStep] = useState<Step>(() => (getAccessToken() ? 'loading' : 'signin'));
  const [organizations, setOrganizations] = useState<MyOrganization[]>([]);
  const [org, setOrg] = useState<Organization | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');
  // Guards `onboarding.completed` to fire exactly once per mount, even though
  // `step === 'workspace' && org` can re-render multiple times.
  const completedRef = useRef(false);

  useEffect(() => {
    const index = STEP_INDEX[step];
    if (index !== undefined) {
      track('onboarding.step_viewed', { step, index });
    }
  }, [step]);

  useEffect(() => {
    if (step === 'workspace' && org && !completedRef.current) {
      completedRef.current = true;
      track('onboarding.completed', { steps_completed: TOTAL_ONBOARDING_STEPS });
    }
  }, [step, org]);

  // Feature 036 FR-006: "invite your team" stays hidden until the first-run
  // guided demo completes (or is skipped) — this workspace screen is reached
  // right after org creation, the same moment the demo wizard first appears
  // on the dashboard, so it needs the same gate. Orgs with no demo at all
  // (disabled, or already long finished) are unaffected — `demo` is simply
  // null/archived.
  const demoQuery = useQuery({
    queryKey: ['demo-status', org?.slug],
    queryFn: () => getDemoStatus(org!.slug),
    enabled: step === 'workspace' && !!org,
  });
  const inviteGated = demoQuery.data ? demoQuery.data.status !== 'archived' : false;

  /** Cache the choice and enter that org's dashboard directly — used both
   * for "the cache already told us where to go" and "the user just picked
   * one from the list", so the caching behavior is identical either way. */
  function enterOrganization(slug: string): void {
    setCachedOrgSlug(slug);
    window.location.href = href.org(slug);
  }

  /** Decide where a signed-in caller belongs: their cached org (if still
   * valid), their one-and-only org (no real choice to make), a picker (2+
   * orgs), or org creation (none yet). Also the recovery path for an
   * expired/invalid token. */
  async function resolveDestination(): Promise<void> {
    let orgs: MyOrganization[];
    try {
      orgs = await getMyOrganizations();
    } catch {
      clearAccessToken();
      setStep('signin');
      return;
    }

    const cachedSlug = getCachedOrgSlug();
    const cachedMatch = cachedSlug && orgs.find((o) => o.slug === cachedSlug);
    if (cachedMatch) {
      // A returning caller with a cached org never walks the create-org ->
      // workspace sequence at all — that IS the onboarding wizard being
      // skipped (as distinct from a fresh signup completing it).
      track('onboarding.skipped', { steps_completed: 0 });
      enterOrganization(cachedMatch.slug);
      return;
    }
    if (orgs.length === 1) {
      track('onboarding.skipped', { steps_completed: 0 });
      enterOrganization(orgs[0].slug);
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
            <p className="muted">Loading your workspaces…</p>
          </div>
        );
      case 'select-org':
        return (
          <SelectOrganization
            organizations={organizations}
            onSelect={enterOrganization}
            onCreateNew={() => setStep('create-org')}
          />
        );
      case 'create-org':
        return (
          <CreateOrg
            onCreated={(created) => {
              if (created.slug) setCachedOrgSlug(created.slug);
              track('onboarding.step_completed', { step: 'create-org', index: 1 });
              setOrg(created);
              setStep('workspace');
            }}
          />
        );
      case 'workspace':
        return org ? (
          <>
            <div className="card">
              <h1>Welcome to {org.name}</h1>
              <p className="muted">Your workspace is ready.</p>
              <a className="button" href={href.org(org.slug)}>
                Open org dashboard
              </a>
              <p className="muted small">{org.workspaceUrl}</p>
            </div>
            {inviteGated ? (
              <div className="card">
                <p className="muted">Finish (or skip) the guided demo to invite your team.</p>
              </div>
            ) : (
              <Invitations slug={org.slug} />
            )}
            <LiveIncident slug={org.slug} />
            <GuestJoinConfig slug={org.slug} />
            <AdmissionPolicyConfig slug={org.slug} />
            <SsoConfig slug={org.slug} />
            <Billing slug={org.slug} />
          </>
        ) : (
          <CreateOrg
            onCreated={(created) => {
              if (created.slug) setCachedOrgSlug(created.slug);
              track('onboarding.step_completed', { step: 'create-org', index: 1 });
              setOrg(created);
              setStep('workspace');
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

  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      {renderStep()}
    </main>
  );
}
