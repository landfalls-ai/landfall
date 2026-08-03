// SecuritySettingsPage — feature 043, reworked by feature 048 (task 3 / task
// 7). Where an organization configures how its people sign in.
//
// The panel order inside `SecurityPanel` is deliberate: a provider is useless
// without a domain claim if you want email routing or auto-linking, but a
// domain claim is meaningless without a provider. Provider first is the order
// the setup actually happens in, and it is the order SC-001's fifteen minutes
// assumes.
//
// Feature 048 mounts the persistent `AppRail` here (this page used to have no
// account chrome of its own at all) and gives this content a SECOND entrance
// from the org dashboard's Settings > Security & SSO tab
// (`OrgDashboardPage.tsx`) — both render the same `SecurityPanel`, so there is
// exactly one implementation to keep correct.
import React from 'react';
import { AppRail } from '../shell/AppRail';
import { useOrgName } from '../features/org/useOrgName';
import { SecurityPanel } from '../features/settings/SecurityPanel';
import '../shell/shell.css';

export function SecuritySettingsPage({ slug }: { slug: string }): React.ReactElement {
  const orgName = useOrgName(slug);
  return (
    <div className="shell">
      <AppRail slug={slug} orgName={orgName} section="settings" />
      <main className="shell-main">
        <div className="app" style={{ minHeight: '100vh' }}>
          <h1 style={{ alignSelf: 'flex-start', width: '100%', maxWidth: 400 }}>Security</h1>
          <SecurityPanel slug={slug} />
        </div>
      </main>
    </div>
  );
}
