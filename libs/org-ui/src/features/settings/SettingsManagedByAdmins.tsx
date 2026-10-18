// SettingsManagedByAdmins: what a member who is not an owner or admin sees at an
// organization Settings address (feature 20260904-091743, FR-002; cut down by
// specs/20261018-ui-overhaul, T068). One sentence naming the admins and the way
// to their own settings, never a form and no list of what the settings hold. The
// server refuses the settings routes for this member regardless.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { listAdmins } from '../../api';
import { handleLinkClick, href } from '../../host';
import './settings.css';

/** The most admin names shown before "and N others". */
export const MAX_ADMIN_NAMES = 3;

/** The admins as a phrase: "Ada", "Ada and Grace", "Ada, Grace and Linus", "Ada, Grace, Linus and 2 others". */
export function adminNamesPhrase(names: readonly string[]): string[] {
  const shown = names.slice(0, MAX_ADMIN_NAMES);
  const rest = names.length - shown.length;
  if (rest > 0) return [...shown, `${rest} other${rest === 1 ? '' : 's'}`];
  return [...shown];
}

export function SettingsManagedByAdmins({ slug, orgName }: { slug: string; orgName?: string | null }): React.ReactElement {
  const admins = useQuery({ queryKey: ['org-admins', slug], queryFn: () => listAdmins(slug), staleTime: 60_000 });
  const names = adminNamesPhrase(admins.data?.map((a) => a.displayName) ?? []);
  const named = admins.data?.length ?? 0;
  const others = named > MAX_ADMIN_NAMES;
  const subject = orgName ?? slug;
  const meHref = href.me(slug);
  return (
    <section className="st-managed" data-testid="settings-managed-by-admins">
      <p className="st-managed-text">
        {named > 0 ? (
          <>
            Settings for <b>{subject}</b> are managed by{' '}
            {names.map((n, i) => (
              <React.Fragment key={n}>
                {i > 0 && (i === names.length - 1 ? ' and ' : ', ')}
                {others && i === names.length - 1 ? n : <b>{n}</b>}
              </React.Fragment>
            ))}
            .
          </>
        ) : (
          <>
            Settings for <b>{subject}</b> are managed by its admins.
          </>
        )}{' '}
        <a href={meHref} onClick={(e) => handleLinkClick(e, meHref)}>
          Your settings
        </a>{' '}
        has your own profile and keys.
      </p>
    </section>
  );
}
