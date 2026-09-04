// SettingsManagedByAdmins — what a member who is not an owner or admin sees at
// an organization Settings address (feature 20260904-091743, FR-002): an
// explanation, the admins' names, and the way to their own settings. Never a
// form. The server refuses the settings routes for this member regardless.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { listAdmins } from '../../api';
import { href } from '../../app/routes';
import { handleLinkClick } from '../../app/navigate';

export function SettingsManagedByAdmins({ slug, orgName }: { slug: string; orgName?: string | null }): React.ReactElement {
  const admins = useQuery({ queryKey: ['org-admins', slug], queryFn: () => listAdmins(slug), staleTime: 60_000 });
  const names = admins.data?.map((a) => a.displayName) ?? [];
  return (
    <section className="card" data-testid="settings-managed-by-admins">
      <h2>Organization settings are managed by your admins</h2>
      <p>
        Sign-in, governance, workflows, integrations, Beacon&apos;s instructions and the audit log for{' '}
        <b>{orgName ?? slug}</b> are configured by the organization&apos;s owners and admins.
      </p>
      {admins.isLoading && <p className="muted small">Finding your admins…</p>}
      {admins.isError && <p className="muted small">Ask your organization&apos;s owner if you need a setting changed.</p>}
      {names.length > 0 && (
        <p>
          You can ask{' '}
          {names.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && (i === names.length - 1 ? ' or ' : ', ')}
              <b>{n}</b>
            </React.Fragment>
          ))}
          .
        </p>
      )}
      <p className="muted small">
        Your own profile, connected assistants and API keys are under{' '}
        <a href={href.me(slug)} onClick={(e) => handleLinkClick(e, href.me(slug))}>
          Your settings
        </a>
        .
      </p>
    </section>
  );
}
