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
import { AppRail } from '../shell/AppRail';
import { useOrgName } from '../features/org/useOrgName';
import '../shell/shell.css';

export function IntegrationsPage({ slug }: { slug: string }): React.ReactElement {
  const orgName = useOrgName(slug);

  useEffect(() => {
    window.location.replace(`${href.org(slug)}&tab=integrations`);
  }, [slug]);

  // This renders for the brief moment before the redirect above takes effect
  // (or if the browser is slow to act on it) — the rail so the chrome doesn't
  // flash empty, and a plain sentence rather than the catalog itself, since
  // rendering it here would recreate the exact duplication this fix removes.
  return (
    <div className="shell">
      <AppRail slug={slug} orgName={orgName} section="integrations" />
      <main className="shell-main" style={{ padding: 40 }}>
        <p className="muted">Taking you to Integrations…</p>
      </main>
    </div>
  );
}
