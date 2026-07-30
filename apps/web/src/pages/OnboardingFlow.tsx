// The onboarding state machine: signin → verify → create-org → workspace.
// Extracted from App.tsx so the route switch stays hookless.
import React, { useState } from 'react';
import { getAccessToken, type Organization } from '../api';
import { href } from '../app/routes';
import { Brand } from '../ds';
import { LoginForm } from '../features/auth/LoginForm';
import { RegisterForm } from '../features/auth/RegisterForm';
import { ResetPasswordForm } from '../features/auth/ResetPasswordForm';
import { Verify } from '../onboarding/Verify';
import { CreateOrg } from '../onboarding/CreateOrg';
import { Invitations } from '../members/Invitations';
import { SsoConfig } from '../admin/SsoConfig';
import { GuestJoinConfig } from '../admin/GuestJoinConfig';
import { Billing } from '../billing/Billing';
import { LiveIncident } from '../incidents/LiveIncident';

type Step = 'signin' | 'verify' | 'create-org' | 'workspace';

function initialStep(token: string | null): Step {
  if (token) return 'verify';
  if (getAccessToken()) return 'create-org';
  return 'signin';
}

export function OnboardingFlow({ token }: { token: string | null }): React.ReactElement {
  const [step, setStep] = useState<Step>(() => initialStep(token));
  const [org, setOrg] = useState<Organization | null>(null);
  // Default sign-in method is now username/password (feature 037); the
  // magic-link 'verify' step above still handles a token arriving in the URL.
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');

  function renderStep(): React.ReactElement {
    switch (step) {
      case 'verify':
        return <Verify token={token ?? ''} onVerified={() => setStep('create-org')} />;
      case 'create-org':
        return (
          <CreateOrg
            onCreated={(created) => {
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
            <Invitations slug={org.slug} />
            <LiveIncident slug={org.slug} />
            <GuestJoinConfig slug={org.slug} />
            <SsoConfig slug={org.slug} />
            <Billing slug={org.slug} />
          </>
        ) : (
          <CreateOrg
            onCreated={(created) => {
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
              onRegistered={() => setStep('create-org')}
              onSwitchToLogin={() => setAuthMode('login')}
            />
          );
        }
        if (authMode === 'reset') {
          return <ResetPasswordForm onBackToLogin={() => setAuthMode('login')} />;
        }
        return (
          <LoginForm
            onSignedIn={() => setStep('create-org')}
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
