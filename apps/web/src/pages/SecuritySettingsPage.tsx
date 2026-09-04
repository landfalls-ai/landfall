// SecuritySettingsPage — feature 043, reworked by feature 048 (task 3 / task
// 7). Where an organization configures how its people sign in.
//
// The panel order inside `SecurityPanel` is deliberate: a provider is useless
// without a domain claim if you want email routing or auto-linking, but a
// domain claim is meaningless without a provider. Provider first is the order
// the setup actually happens in, and it is the order SC-001's fifteen minutes
// assumes.
//
// Feature 048 put this page inside the persistent `AppRail` chrome (it used to
// have no account chrome of its own at all — the rail itself is mounted once
// by `App.tsx` now) and gives this content a SECOND entrance
// from the org dashboard's Settings > Security & SSO tab
// (`OrgDashboardPage.tsx`) — both render the same `SecurityPanel`, so there is
// exactly one implementation to keep correct.
import React from 'react';
import { SecurityPanel } from '../features/settings/SecurityPanel';
import { SettingsManagedByAdmins } from '../features/settings/SettingsManagedByAdmins';
import { useMyRole } from '../app/useMyRole';
import '../shell/shell.css';

export function SecuritySettingsPage({ slug }: { slug: string }): React.ReactElement {
  // The `.shell` wrapper and `AppRail` are mounted ONCE by `App.tsx`.
  // Feature 20260904-091743: same gate as the dashboard's Settings tab.
  const role = useMyRole(slug);
  return (
    <main className="shell-main">
      <div className="app" style={{ minHeight: '100vh' }}>
        <h1 style={{ alignSelf: 'flex-start', width: '100%', maxWidth: 400 }}>Security</h1>
        {role.ready && !role.isAdmin && <SettingsManagedByAdmins slug={slug} />}
        {role.isAdmin && <SecurityPanel slug={slug} />}
      </div>
    </main>
  );
}
