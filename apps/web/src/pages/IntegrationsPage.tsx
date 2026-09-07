// IntegrationsPage — feature 048 (task 6). This used to be the whole
// Integrations surface; it is now a thin backward-compatibility redirect.
//
// The real catalog + config-detail body moved to
// `features/integrations/IntegrationsPanel.tsx`, mounted directly inside the
// org dashboard's own Integrations tab — before this change there were two
// surfaces for one concept (a partial list on the dashboard tab, and this
// full page one click away). `?integrations=1` links still exist in emails
// and in-app deep links, so the URL must keep resolving; it just hands off to
// the dashboard's tab instead of rendering a second copy of the catalog.
import React, { useEffect } from 'react';
import { href } from '../app/routes';
import { navigate } from '../app/navigate';
import '../shell/shell.css';

export function IntegrationsPage({ slug }: { slug: string }): React.ReactElement {
  useEffect(() => {
    // Client-side, replacing the history entry — `window.location.replace`
    // here was a full document reload on every rail/legacy Integrations link.
    // `?integrations=1&section=marketplace` lands on the Marketplace tab
    // (20260906-204144-data-source-sdk, US5); anything else is the catalog.
    const section = new URLSearchParams(window.location.search).get('section');
    const suffix = section === 'marketplace' ? '&section=marketplace' : '';
    navigate(`${href.org(slug)}&tab=integrations${suffix}`, { replace: true });
  }, [slug]);

  // This renders for the brief moment before the redirect above takes effect —
  // the persistent rail is already mounted by `App.tsx`, so just a plain
  // sentence rather than the catalog itself, since rendering it here would
  // recreate the exact duplication this fix removes.
  return (
    <main className="shell-main" style={{ padding: 40 }}>
      <p className="muted">Taking you to Integrations…</p>
    </main>
  );
}
