// Shared chrome for the document-style views of an incident (Postmortem,
// Comms, Status).
//
// Feature 048 follow-up: these pages used to run a THIRD navigation system
// (a brand wordmark + a right-side BackButton, no rail). Design revision
// 2026-09-03: they are now views OF the war room, like Canvas and Context —
// the incident page owns the shell (rail, incident header, tab strip, chat
// panel), and this component only hands it the document's content, its
// one-line note and its actions, which ride the tab strip's right end. So a
// tab switch anywhere in an incident is a content swap, never a change of
// chrome, and the room's chat stays beside the document being written.
//
// WHICH incident page is the HOST's (specs/20260914-090029-edge-desktop-
// parity, P3c): `WarRoomPage` on the web, `IncidentPage` in the Edge panel.
// `orgHost().docFrame` renders it around this document.
import React from 'react';
import type { IncidentTab } from '@landfall/warroom-ui';
import { orgHost } from '../../host';
import './doc.css';

interface DocShellProps {
  slug: string;
  incident: string;
  /** Which incident view this page is — the sub-tab strip's active tab. */
  tab: Exclude<IncidentTab, 'canvas'>;
  /** Right-side note in the tab strip (e.g. "✦ A draft built from the timeline"). */
  note?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

// 2026-09-21: the per-page `width` (postmortem 780, comms 720, status 820) is
// gone — the document column is fluid like every other page, and running
// text keeps its measure through `.doc-prose`'s own `max-width`.
export function DocShell({ slug, incident, tab, note, actions, children }: DocShellProps): React.ReactElement {
  return orgHost().docFrame({ slug, incident, tab, doc: { note, actions, children } });
}
