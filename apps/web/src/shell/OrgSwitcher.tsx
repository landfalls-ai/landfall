// The organization switcher, as reached from the persistent rail's monogram.
//
// This is the modal form of what `features/auth/SwitchOrgMenu` did as two
// buttons in the org dashboard's top bar. The behaviour is deliberately
// IDENTICAL — only the surface changed, because the rail is now the one place
// account chrome lives and the dashboard's top bar no longer exists.
//
// The two actions stay separate for the reason 045 recorded: switching keeps
// you signed in but re-mints a differently-pinned session (and where that would
// widen privilege, the server hands back a `startUrl` and the browser
// authenticates through that organization's own branch instead). Signing out
// destroys the session. Conflating them is how people end up in the wrong
// organization believing they switched.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  clearSession,
  getMyOrganizations,
  getRefreshToken,
  revokeSession,
  setSession,
  switchOrganization,
} from '../api';
import { Button, Modal } from '@landfall/warroom-ui';
import { href } from '../app/routes';

interface OrgSwitcherProps {
  /** The organization currently open — excluded from the list. */
  currentSlug: string;
  onClose: () => void;
}

/**
 * Sign out. Exported (specs/20261018-ui-overhaul, T031) so the rail's account menu and its phone
 * "More" sheet call the same action the switcher's button does, instead of a second copy.
 */
export async function signOut(): Promise<void> {
  // feature 114: revoke the refresh chain server-side FIRST — best-effort,
  // never blocks or fails the sign-out itself (revokeSession swallows its
  // own errors) — so a stray copy of the token elsewhere can't keep
  // silently refreshing after this.
  const rt = getRefreshToken();
  if (rt) await revokeSession(rt);
  clearSession();
  window.location.href = '/';
}

export function OrgSwitcher({ currentSlug, onClose }: OrgSwitcherProps): React.ReactElement {
  const [error, setError] = React.useState<string | null>(null);

  const orgsQuery = useQuery({ queryKey: ['my-organizations'], queryFn: getMyOrganizations, staleTime: 60_000 });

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
        window.location.assign(result.startUrl);
        return;
      }
      setError(`Sign-in is unavailable for ${slug}. Please contact support.`);
    } catch {
      setError('Could not switch organization. Please try again.');
    }
  }

  const others = (orgsQuery.data ?? []).filter((o) => o.slug !== currentSlug);

  return (
    <Modal title="Switch organization" onClose={onClose} width={380}>
      <div className="rail-switch">
        {orgsQuery.isLoading && <p className="muted">Loading…</p>}
        {!orgsQuery.isLoading && others.length === 0 && (
          <p className="muted">You only belong to this organization.</p>
        )}
        {others.map((o) => (
          <button
            key={o.slug}
            type="button"
            className="rail-switch-row"
            onClick={() => void choose(o.slug)}
          >
            {o.name}
          </button>
        ))}
        {error && <p className="error">{error}</p>}
        <div className="rail-switch-foot">
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </div>
    </Modal>
  );
}
