// DeclareIncidentButton — feature 048 (Problem B): the org dashboard had no
// way to start an incident at all, for a product whose entire purpose is
// spinning up a war room. This is the persistent, primary, top-right action
// on every org-level view.
//
// Reuses the existing incident-creation path rather than writing a new API
// client: `createIncident` (api/incidents.ts) is the same call
// `incidents/LiveIncident.tsx` used from the onboarding flow. On success it
// navigates straight into the new war room, exactly as the product's whole
// premise ("something breaks, a war room spins up") implies — there is
// nothing useful to look at on a freshly-created, still-empty incident from
// the dashboard.
import React, { useState } from 'react';
import { createIncident } from '../../api';
import { href } from '../../app/routes';
import { Button } from '@landfall/warroom-ui';
import { humanizeApiError, isSessionExpired } from './apiErrors';

export function DeclareIncidentButton({ slug }: { slug: string }): React.ReactElement {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDeclare(): Promise<void> {
    setError(null);
    setCreating(true);
    try {
      const incident = await createIncident(slug);
      // `incident.created` is emitted by the server (feature 102). This call
      // site used to hardcode `source: 'manual', is_demo: false`, which made
      // both properties constants: every incident looked manual and real, so
      // neither could be used to segment anything. The server knows which it
      // actually is.
      window.location.href = href.warroom(slug, incident.id);
      // Deliberately no `finally { setCreating(false) }` — the navigation
      // above is about to unmount this component, and re-enabling the button
      // for the instant before that happens would just invite a double-click.
    } catch (err) {
      if (isSessionExpired(err)) {
        // The guard in App.tsx normally catches this before the dashboard
        // ever mounts; this covers the token expiring mid-visit.
        const destination = window.location.pathname + window.location.search;
        window.location.href = href.signIn(destination);
        return;
      }
      setError(humanizeApiError(err, 'Could not start a new incident.'));
      setCreating(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <Button variant="primary" onClick={() => void onDeclare()} disabled={creating}>
        {creating ? 'Declaring…' : '+ Declare incident'}
      </Button>
      {error && (
        <span className="ds-error" style={{ maxWidth: 240, textAlign: 'right' }}>
          {error}
        </span>
      )}
    </div>
  );
}
