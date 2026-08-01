// ConnectAssistantAction — "point my phone at THIS incident" (feature 042,
// US4/FR-033).
//
// Sibling to ShareIncidentDialog and AgentShareDialog, and deliberately NOT
// built on either of their tokens. Those mint a single-use credential that
// grants a person a session; this one hands out a plain URL that grants
// nothing at all until somebody signs in and consents on Landfall's own screen.
//
// The URL is the tightest scope the connector offers: a connection made through
// it can read this ONE incident and is refused for every other incident in the
// same organization. That is the right default for the message a manager
// actually receives — "here's the incident" — and it means forwarding the link
// to the wrong person exposes one outage rather than the whole account.

import React from 'react';
import { Button, Modal, SectionLabel } from '../../ds';
import { connectorUrlFor } from '../../api/assistants';

export function ConnectAssistantAction({
  slug,
  incidentNumber,
  displayId,
  onClose,
}: {
  slug: string;
  /** The per-org incident number (feature 031) — never the raw id. */
  incidentNumber: number | null;
  displayId: string;
  onClose: () => void;
}): React.ReactElement {
  const [copied, setCopied] = React.useState(false);

  // Without a number there is no incident-scoped resource URL to build, so fall
  // back to the organization-wide one rather than inventing a path.
  const url = connectorUrlFor(slug, incidentNumber ?? undefined);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the field stays selectable */
    }
  };

  return (
    <Modal title={`Connect an assistant to ${displayId}`} onClose={onClose} width={560}>
      <p className="wr-share-hint">
        Add this URL to Claude (mobile or desktop) or the ChatGPT app. Whoever adds it will be
        asked to sign in to Landfall and approve the connection — the URL on its own grants
        nothing.
      </p>
      <SectionLabel>Connector URL</SectionLabel>
      <code style={{ display: 'block', overflowX: 'auto', padding: '8px 0' }}>{url}</code>
      <p className="wr-share-hint">
        {incidentNumber === null
          ? 'This covers every incident in the organization.'
          : `A connection made with this URL can read ${displayId} and nothing else — not other incidents, not other organizations.`}{' '}
        It is read-only: it cannot approve a fix, run anything, change a severity, page anyone, or
        message a stakeholder.
      </p>
      <div style={{ display: 'flex', gap: 12 }}>
        <Button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy URL'}</Button>
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}
