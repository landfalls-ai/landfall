// AgentShareDialog — the "Share with agent" magic link (feature 021). Mints a
// fresh single-use join ticket and shows the copyable instruction block: paste
// it into Claude Code / Codex (with the `landfall` MCP server configured) and the
// agent calls join_war_room, becoming a live investigator in THIS room. The link
// is a single-use credential — each open mints a new one; expired/used links
// simply mint again.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, SectionLabel } from '../../ds';
import { createAgentShareLink } from '../../api';

export function AgentShareDialog({
  slug,
  incident,
  onClose,
}: {
  slug: string;
  incident: string;
  onClose: () => void;
}): React.ReactElement {
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ['agent-share-link', slug, incident],
    queryFn: () => createAgentShareLink(slug, incident),
    // Single-use credential: always mint fresh, never cache across opens.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [copied, setCopied] = React.useState(false);

  const copy = async (): Promise<void> => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.instructions);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the block stays selectable */
    }
  };

  return (
    <Modal title="Share with agent" onClose={onClose} width={640}>
      <p className="wr-share-hint">
        Paste this into any teammate&apos;s MCP-capable agent (Claude Code, Codex, …). It joins
        this war room as a live investigator: their findings land here in realtime, and
        <code> get_updates</code> feeds them everyone else&apos;s. The link is single-use and
        expires in 15 minutes — mint a new one per teammate.
      </p>
      {error && <p className="wr-share-error">Could not mint a link: {(error as Error).message}</p>}
      {data && (
        <>
          <SectionLabel>Agent instructions</SectionLabel>
          <textarea
            className="wr-share-block"
            readOnly
            value={data.instructions}
            rows={12}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      )}
      <div className="wr-share-actions">
        <Button variant="primary" onClick={copy} disabled={!data}>
          {copied ? '✓ Copied' : 'Copy instructions'}
        </Button>
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? 'Minting…' : 'New link'}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
