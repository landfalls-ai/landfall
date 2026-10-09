// ShareIncidentDialog — the human-facing "Share" action (feature 037, US4).
// Sibling to AgentShareDialog: mints a fresh single-use link a member can
// hand to a teammate or outside responder. An existing-account recipient
// lands directly in this incident; a recipient with no account joins as a
// named guest only if the organization's guest-join setting allows it.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, SectionLabel } from '../ds';
import { createIncidentShareLink } from '../api/warroom';

export function ShareIncidentDialog({
  slug,
  incident,
  onClose,
}: {
  slug: string;
  incident: string;
  onClose: () => void;
}): React.ReactElement {
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ['incident-share-link', slug, incident],
    queryFn: () => createIncidentShareLink(slug, incident),
    // Single-use credential: always mint fresh, never cache across opens.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [copied, setCopied] = React.useState(false);

  const copy = async (): Promise<void> => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the field stays selectable */
    }
  };

  return (
    <Modal title="Share this incident" onClose={onClose} width={560}>
      <p className="wr-share-hint">
        Anyone with an existing account lands directly in this incident. Someone without one can
        join as a named guest, if your organization allows guest access. The link works once and
        expires in 15 minutes, so create a new one for each person.
      </p>
      {error && <p className="wr-share-error">Could not create a link: {(error as Error).message}</p>}
      {data && (
        <>
          <SectionLabel>Share link</SectionLabel>
          <input
            className="wr-share-block"
            readOnly
            value={data.shareUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      )}
      <div className="wr-share-actions">
        <Button variant="primary" onClick={copy} disabled={!data}>
          {copied ? '✓ Copied' : 'Copy link'}
        </Button>
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? 'Creating…' : 'New link'}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
