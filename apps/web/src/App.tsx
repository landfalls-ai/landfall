// Hookless route switch — all state lives in the pages.
import React from 'react';
import { parseRoute } from './app/routes';
import { OnboardingFlow } from './pages/OnboardingFlow';
import { AcceptInvite } from './invitations/AcceptInvite';
import { WarRoomPage } from './pages/WarRoomPage';
import { PostmortemPage } from './pages/PostmortemPage';
import { CommsPage } from './pages/CommsPage';
import { StatusPage } from './pages/StatusPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { OrgDashboardPage } from './pages/OrgDashboardPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { CliAuthHandoff } from './features/auth/CliAuthHandoff';
import { SsoCompletePage } from './pages/SsoCompletePage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { ConnectAssistantPage } from './pages/ConnectAssistantPage';
import { Brand } from './ds';
import './styles.css';

export function App(): React.ReactElement {
  const route = parseRoute();
  switch (route.kind) {
    case 'warroom':
      return <WarRoomPage slug={route.slug} incident={route.incident} />;
    case 'integrations':
      return <IntegrationsPage slug={route.slug} />;
    case 'security':
      return <SecuritySettingsPage slug={route.slug} />;
    case 'org':
      return <OrgDashboardPage slug={route.slug} />;
    case 'postmortem':
      return <PostmortemPage slug={route.slug} incident={route.incident} />;
    case 'comms':
      return <CommsPage slug={route.slug} incident={route.incident} />;
    case 'status':
      return <StatusPage slug={route.slug} incident={route.incident} />;
    case 'accept-invite':
      return (
        <main className="app">
          <div className="brand">
            <Brand size={22} />
          </div>
          <AcceptInvite />
        </main>
      );
    case 'reset-password':
      return <ResetPasswordPage token={route.token} />;
    case 'cli-auth':
      return <CliAuthHandoff />;
    case 'connect-assistant':
      return <ConnectAssistantPage slug={route.slug} req={route.req} />;
    case 'sso-complete':
      return <SsoCompletePage token={route.token} org={route.org} returnTo={route.returnTo} />;
    case 'onboarding':
    default:
      return <OnboardingFlow />;
  }
}
