// SwitchOrgMenu.tsx — feature 045, FR-024 / FR-025.
//
// Two actions that people constantly conflate, kept deliberately apart:
//
//   • SWITCH ORGANIZATION — you stay signed in. Because the session pin is
//     one-organization-per-session, changing organization means obtaining a
//     DIFFERENTLY-PINNED session, which the server re-mints only where that
//     grants exactly what a fresh sign-in there would have. Where it would not
//     — an SSO-required or Landfall-internal target, or a session that
//     authenticated by some other means — the server returns a `startUrl`
//     instead and the browser authenticates through that organization's own
//     branch. Nothing is ever relaxed; the old session stays valid only for its
//     own organization (SC-014).
//
//   • SIGN OUT — the session is gone, so the next visit resolves to no
//     organization and the picker is shown, with the recall list making
//     re-entry one click (FR-024, SC-013). Signing out deliberately does NOT
//     clear that list: forgetting which organizations exist on this device is a
//     separate, explicit action on the picker itself (FR-013).

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  clearSession,
  getMyOrganizations,
  getRefreshToken,
  revokeSession,
  setSession,
  switchOrganization,
} from '../../api';
import { Button } from '@landfall/warroom-ui';
import { href } from '../../app/routes';

interface SwitchOrgMenuProps {
  /** The organization currently open — excluded from the list. */
  currentSlug: string;
}

export function SwitchOrgMenu({ currentSlug }: SwitchOrgMenuProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const orgsQuery = useQuery({
    queryKey: ['my-organizations'],
    queryFn: getMyOrganizations,
    enabled: open,
    staleTime: 60_000,
  });

  async function choose(slug: string): Promise<void> {
    setError(null);
    try {
      const result = await switchOrganization(slug);
      if (result.accessToken) {
        setSession({ accessToken: result.accessToken, refreshToken: result.refreshToken });
        window.location.href = href.org(result.orgSlug);
        return;
      }
      if (result.startUrl) {
        // Not a failure: re-minting there would have been a privilege
        // widening, so authenticate through that organization's own branch.
        window.location.assign(result.startUrl);
        return;
      }
      setError(`Sign-in is unavailable for ${slug}. Please contact support.`);
    } catch {
      setError('Could not switch organization. Please try again.');
    }
  }

  async function signOut(): Promise<void> {
    // feature 114: same best-effort server-side revoke as OrgSwitcher.tsx's
    // own sign-out — this is a second, independent sign-out surface, not a
    // shared component, so both need the same wiring.
    const rt = getRefreshToken();
    if (rt) await revokeSession(rt);
    clearSession();
    window.location.href = '/';
  }

  const others = (orgsQuery.data ?? []).filter((o) => o.slug !== currentSlug);

  return (
    <>
      <Button variant="outline" style={{ marginLeft: 'auto' }} onClick={() => setOpen(!open)}>
        Switch organization
      </Button>
      <Button variant="outline" onClick={signOut}>
        Sign out
      </Button>
      {open && (
        <div className="card od-switch-org">
          {orgsQuery.isLoading && <p className="muted">Loading…</p>}
          {!orgsQuery.isLoading && others.length === 0 && (
            <p className="muted">You only belong to this organization.</p>
          )}
          {others.map((o) => (
            <button key={o.slug} type="button" className="link" onClick={() => void choose(o.slug)}>
              {o.name}
            </button>
          ))}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </>
  );
}
