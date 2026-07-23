import React, { useState } from 'react';
import { getAccessToken, type Organization } from './api';
import { SignIn } from './onboarding/SignIn';
import { Verify } from './onboarding/Verify';
import { CreateOrg } from './onboarding/CreateOrg';
import { AcceptInvite } from './invitations/AcceptInvite';
import { Invitations } from './members/Invitations';
import { SsoConfig } from './admin/SsoConfig';
import { Billing } from './billing/Billing';
import { LiveIncident } from './incidents/LiveIncident';
import { WarRoom } from './warroom/WarRoom';
import { IntegrationsPage } from './integrations/IntegrationsPage';
import { OrgDashboard } from './org/OrgDashboard';
import './styles.css';

type Step = 'signin' | 'verify' | 'create-org' | 'workspace';

// The invitation-accept flow and the onboarding magic-link flow both arrive
// with a `?token=` query param. We disambiguate purely by path: invite emails
// link to `/invitations/accept`, while magic links land on the app root. An
// explicit `?invite=` param also forces the accept flow regardless of path.
function isAcceptRoute(): boolean {
  const path = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  return path === '/invitations/accept' || params.has('invite');
}

function initialStep(): Step {
  const token = new URLSearchParams(window.location.search).get('token');
  if (token) {
    return 'verify';
  }
  if (getAccessToken()) {
    return 'create-org';
  }
  return 'signin';
}

function warroomParams(): { slug: string; incident: string } | null {
  const p = new URLSearchParams(window.location.search);
  if (p.get('warroom')) return { slug: p.get('slug') ?? '', incident: p.get('incident') ?? '' };
  return null;
}

function integrationsParams(): { slug: string } | null {
  const p = new URLSearchParams(window.location.search);
  if (p.get('integrations')) return { slug: p.get('slug') ?? '' };
  return null;
}

function orgParams(): { slug: string } | null {
  const p = new URLSearchParams(window.location.search);
  if (p.get('org')) return { slug: p.get('slug') ?? '' };
  return null;
}

export function App(): React.ReactElement {
  const wr = warroomParams();
  if (wr) return <WarRoom slug={wr.slug} incident={wr.incident} />;
  const integ = integrationsParams();
  if (integ) return <IntegrationsPage slug={integ.slug} />;
  const orgDash = orgParams();
  if (orgDash) return <OrgDashboard slug={orgDash.slug} />;
  const [step, setStep] = useState<Step>(initialStep);
  const [org, setOrg] = useState<Organization | null>(null);

  // Invitation-accept flow is decided by the URL and short-circuits the
  // onboarding router entirely.
  if (isAcceptRoute()) {
    return (
      <main className="app">
        <div className="brand">Landfall</div>
        <AcceptInvite />
      </main>
    );
  }

  function renderStep(): React.ReactElement {
    switch (step) {
      case 'verify': {
        const token = new URLSearchParams(window.location.search).get('token') ?? '';
        return <Verify token={token} onVerified={() => setStep('create-org')} />;
      }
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
              <a className="button" href={`?org=1&slug=${encodeURIComponent(org.slug)}`}>
                Open org dashboard
              </a>
              <p className="muted small">{org.workspaceUrl}</p>
            </div>
            <Invitations slug={org.slug} />
            <LiveIncident slug={org.slug} />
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
        return <SignIn />;
    }
  }

  return (
    <main className="app">
      <div className="brand">Landfall</div>
      {renderStep()}
    </main>
  );
}
