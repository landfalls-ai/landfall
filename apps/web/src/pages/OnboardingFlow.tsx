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
import React, { useEffect, useState } from 'react';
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
import { Billing } from '../billing/Billing';
import { LiveIncident } from '../incidents/LiveIncident';

type Step = 'loading' | 'signin' | 'select-org' | 'create-org' | 'workspace';

export function OnboardingFlow(): React.ReactElement {
  const [step, setStep] = useState<Step>(() => (getAccessToken() ? 'loading' : 'signin'));
  const [organizations, setOrganizations] = useState<MyOrganization[]>([]);
  const [org, setOrg] = useState<Organization | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');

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
      enterOrganization(cachedMatch.slug);
      return;
    }
    if (orgs.length === 1) {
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
            <SsoConfig slug={org.slug} />
            <Billing slug={org.slug} />
          </>
        ) : (
          <CreateOrg
            onCreated={(created) => {
              if (created.slug) setCachedOrgSlug(created.slug);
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
