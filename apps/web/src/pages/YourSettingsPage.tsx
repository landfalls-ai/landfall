// YourSettingsPage — the member's own settings (feature 20260904-091743):
// Profile, Connected assistants, API keys. Reachable by every member from the
// rail; nothing here is an organization setting. The organization's Settings
// area is the admins' and lives on the dashboard.
import React from 'react';
import { useCurrentUser } from '../app/useCurrentUser';
import { roleLabel, useMyRole } from '../app/useMyRole';
import { href } from '../app/routes';
import { handleLinkClick } from '../app/navigate';
import { useOrgName } from '../features/org/useOrgName';
import { ProfilePanel } from '../features/settings/ProfileSettings';
import { ConnectedAssistants } from '../features/settings/ConnectedAssistants';
import { ApiKeys } from '../features/settings/ApiKeys';
import '../shell/shell.css';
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
      <div className="app" style={{ minHeight: '100vh' }}>
        <header className="od-head" style={{ alignSelf: 'flex-start', width: '100%' }}>
          <h1 style={{ margin: 0 }}>Your settings</h1>
          <p className="muted small" data-testid="your-settings-role">
            {me.name || 'You'} · {orgName ?? slug} · {roleLabel(role.role)}
          </p>
        </header>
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
    </main>
  );
}
