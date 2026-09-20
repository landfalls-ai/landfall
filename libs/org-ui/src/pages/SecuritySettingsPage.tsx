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
import { useMyRole } from '../hooks/useMyRole';
import { PageHeader } from '../features/shared/PageHeader';
import '../features/org/org.css';

export function SecuritySettingsPage({ slug }: { slug: string }): React.ReactElement {
  // The `.shell` wrapper and `AppRail` are mounted ONCE by `App.tsx`.
  // Feature 20260904-091743: same gate as the dashboard's Settings tab.
  // 2026-09-21: same page chrome as the dashboard, too — this used to borrow
  // the centred 400px auth column (`.app`), the only in-shell page that did.
  const role = useMyRole(slug);
  return (
    <main className="shell-main">
      <div className="od-root">
        <PageHeader title="Security" />
        <div className="od-main ds-page-body">
          {role.ready && !role.isAdmin && <SettingsManagedByAdmins slug={slug} />}
          {role.isAdmin && <SecurityPanel slug={slug} />}
        </div>
      </div>
    </main>
  );
}
