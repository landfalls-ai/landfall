// YourSettingsPage — the member's own settings (feature 20260904-091743):
// Profile, Contact, Connected assistants, API keys. Reachable by every member from the
// rail; nothing here is an organization setting. The organization's Settings
// area is the admins' and lives on the dashboard.
import React from 'react';
import { Tabs } from '@landfall/warroom-ui';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { roleLabel, useMyRole } from '../hooks/useMyRole';
import { href } from '../host';
import { useOrgName } from '../hooks/useOrgName';
import { ProfilePanel } from '../features/settings/ProfileSettings';
import { ConnectedAssistants } from '../features/settings/ConnectedAssistants';
import { ApiKeys } from '../features/settings/ApiKeys';
import { ContactSettings } from '../features/settings/ContactSettings';
import { PageHeader } from '../features/shared/PageHeader';
import '../features/org/org.css';
import '../features/settings/yourSettings.css';

export type YourSettingsTab = 'profile' | 'contact' | 'assistants' | 'api-keys';
const TABS: Array<{ id: YourSettingsTab; label: string }> = [
  { id: 'profile', label: 'Profile' },
  { id: 'contact', label: 'Contact' },
  { id: 'assistants', label: 'Connected assistants' },
  { id: 'api-keys', label: 'API keys' },
];

/** Who this is, in which organization, as what. Its own line under the bar: beside the title it took the room the title needed. */
export function yourSettingsMeta(name: string, org: string, role: string): string {
  return `${name || 'You'} · ${org} · ${role}`;
}

export function YourSettingsPage({ slug, tab }: { slug: string; tab?: string | null }): React.ReactElement {
  const me = useCurrentUser();
  const role = useMyRole(slug);
  const orgName = useOrgName(slug);
  const active: YourSettingsTab = TABS.some((t) => t.id === tab) ? (tab as YourSettingsTab) : 'profile';
  return (
    <main className="shell-main">
      <div className="od-root">
        <PageHeader title="Your settings" />
        <div className="od-main ds-page-body">
          <p className="ys-meta" data-testid="your-settings-role">
            {yourSettingsMeta(me.name, orgName ?? slug, roleLabel(role.role))}
          </p>
          {/* Link mode: each tab is an address, a click goes through the host's client-side navigation, and a row too wide for a phone scrolls. */}
          <Tabs
            className="ys-tabs"
            variant="line"
            overflow="scroll"
            aria-label="Your settings"
            items={TABS.map((t) => ({ id: t.id, label: t.label, href: href.me(slug, t.id) }))}
            value={active}
          />
          {active === 'profile' && <ProfilePanel />}
          {active === 'contact' && <ContactSettings slug={slug} />}
          {active === 'assistants' && <ConnectedAssistants slug={slug} />}
          {active === 'api-keys' && <ApiKeys slug={slug} />}
        </div>
      </div>
    </main>
  );
}
