// YourSettingsPage — the member's own settings (feature 20260904-091743):
// Profile, Connected assistants, API keys. Reachable by every member from the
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
import '../features/org/org.css';

export type YourSettingsTab = 'profile' | 'assistants' | 'api-keys';
const TABS: Array<{ id: YourSettingsTab; label: string }> = [
  { id: 'profile', label: 'Profile' },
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
        <div className="od-topbar">
          <h1 className="od-h1 od-h1--bar">Your settings</h1>
          <p className="muted small" data-testid="your-settings-role" style={{ margin: 0 }}>
            {me.name || 'You'} · {orgName ?? slug} · {roleLabel(role.role)}
          </p>
        </div>
        <div className="od-main">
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
        {active === 'assistants' && <ConnectedAssistants slug={slug} />}
        {active === 'api-keys' && <ApiKeys slug={slug} />}
        </div>
      </div>
    </main>
  );
}
