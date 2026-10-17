// YourSettingsPage — the member's own settings (feature 20260904-091743):
// Profile, Contact, Connected assistants, API keys. Reachable by every member from the
// rail; nothing here is an organization setting. The organization's Settings
// area is the admins' and lives on the dashboard.
import React from 'react';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { roleLabel, useMyRole } from '../hooks/useMyRole';
import { href } from '../host';
import { handleLinkClick } from '../host';
import { useOrgName } from '../hooks/useOrgName';
import { ProfilePanel } from '../features/settings/ProfileSettings';
import { ConnectedAssistants } from '../features/settings/ConnectedAssistants';
import { ApiKeys } from '../features/settings/ApiKeys';
import { ContactSettings } from '../features/settings/ContactSettings';
import { PageHeader } from '../features/shared/PageHeader';
import '../features/org/org.css';

export type YourSettingsTab = 'profile' | 'contact' | 'assistants' | 'api-keys';
const TABS: Array<{ id: YourSettingsTab; label: string }> = [
  { id: 'profile', label: 'Profile' },
  { id: 'contact', label: 'Contact' },
  { id: 'assistants', label: 'Connected assistants' },
  { id: 'api-keys', label: 'API keys' },
];

export function YourSettingsPage({ slug, tab }: { slug: string; tab?: string | null }): React.ReactElement {
  const me = useCurrentUser();
  const role = useMyRole(slug);
  const orgName = useOrgName(slug);
  const active: YourSettingsTab = TABS.some((t) => t.id === tab) ? (tab as YourSettingsTab) : 'profile';
  return (
    <main className="shell-main">
      <div className="od-root">
        <PageHeader
          title="Your settings"
          meta={`${me.name || 'You'} · ${orgName ?? slug} · ${roleLabel(role.role)}`}
          metaTestId="your-settings-role"
        />
        <div className="od-main ds-page-body">
        <nav className="od-tabs" style={{ marginBottom: 16 }} aria-label="Your settings">
          {TABS.map((t) => (
            <a
              key={t.id}
              href={href.me(slug, t.id)}
              onClick={(e) => handleLinkClick(e, href.me(slug, t.id))}
              className={`od-tab${active === t.id ? ' od-tab--active' : ''}`}
              aria-current={active === t.id ? 'page' : undefined}
            >
              {t.label}
            </a>
          ))}
        </nav>
        {active === 'profile' && <ProfilePanel />}
        {active === 'contact' && <ContactSettings slug={slug} />}
        {active === 'assistants' && <ConnectedAssistants slug={slug} />}
        {active === 'api-keys' && <ApiKeys slug={slug} />}
        </div>
      </div>
    </main>
  );
}
