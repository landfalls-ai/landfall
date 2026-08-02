// The onboarding state machine: signin → select-org|create-org → workspace.
// Extracted from App.tsx so the route switch stays hookless. The former
// 'verify' step (magic-link) was retired with feature 037 — native
// register/login is now the only sign-in path handled here.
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
import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  getAccessToken,
  clearAccessToken,
  getMe,
  getMyOrganizations,
  getDemoStatus,
  type MyOrganization,
  type Organization,
} from '../api';
import { href } from '../app/routes';
import { Brand } from '../ds';
import { OrgPicker } from '../features/auth/OrgPicker';
import { OrgAuthGate } from '../features/auth/OrgAuthGate';
import { rememberOrg } from '../features/auth/orgRecall';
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

export function OnboardingFlow(): React.ReactElement {
  const [step, setStep] = useState<Step>(() => (getAccessToken() ? 'loading' : 'signin'));
  const [organizations, setOrganizations] = useState<MyOrganization[]>([]);
  const [org, setOrg] = useState<Organization | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');
  /**
   * The organization chosen on the picker, but not yet authenticated into
   * (spec, Key Entities: "Pending sign-in"). `null` ⇒ show the picker. It lives
   * in component state, not storage, so two tabs picking two organizations
   * cannot see each other's choice.
   */
  const [pendingOrg, setPendingOrg] = useState<string | null>(null);
  const [notice] = useState<string | null>(() => signInNotice());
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

  /** Enter that org's dashboard. */
  function enterOrganization(slug: string, displayName?: string): void {
    // Recorded ONLY here, on an authenticated entry, and only ever with a name
    // that came from `GET /me` — the anonymous branch lookup returns none
    // (FR-008/FR-012). This list is offered to signed-OUT people on the picker
    // and is consulted for nothing else.
    if (displayName) rememberOrg(slug, displayName);
    window.location.href = href.org(slug);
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
            <p className="muted">Loading your workspaces…</p>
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
              if (created.slug) rememberOrg(created.slug, created.name);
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
              if (created.slug) rememberOrg(created.slug, created.name);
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

        // ── ORG FIRST (feature 045, US1) ──────────────────────────────────
        // No credential is asked for until the organization is named and the
        // SERVER has said how it authenticates. `OrgAuthGate` renders exactly
        // that answer and nothing else — there is no password form here to
        // fall back to, which is the whole point.
        if (!pendingOrg) {
          return (
            <OrgPicker
              notice={notice}
              onChoose={setPendingOrg}
              onCreateOrganization={() => setAuthMode('register')}
            />
          );
        }
        return (
          <OrgAuthGate
            slug={pendingOrg}
            // FR-017: abandoning a chosen organization is one click and clears
            // no browser state by hand.
            onChangeOrganization={() => setPendingOrg(null)}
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
