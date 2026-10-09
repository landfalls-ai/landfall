// DeclareIncidentButton — feature 048 (Problem B): the org dashboard had no
// way to start an incident at all, for a product whose entire purpose is
// spinning up a war room. This is the persistent, primary, top-right action
// on every org-level view.
//
// 2026-09-28 (room copy and declare): the button now opens
// `DeclareIncidentDialog` instead of creating an untitled incident on click.
// The dialog asks for a name (required), a severity and a short description,
// creates the incident through the same `createIncident` call (now with a
// body the server records on the incident's own `incident.opened`, with who
// declared it), and navigates straight into the new war room, as before.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { DeclareIncidentDialog } from './DeclareIncidentDialog';

export function DeclareIncidentButton({
  slug,
  initiallyOpen = false,
}: {
  slug: string;
  /** Test seam: render with the dialog already open. */
  initiallyOpen?: boolean;
}): React.ReactElement {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)} aria-haspopup="dialog">
        + Declare incident
      </Button>
      {open && <DeclareIncidentDialog slug={slug} onClose={() => setOpen(false)} />}
    </>
  );
}
