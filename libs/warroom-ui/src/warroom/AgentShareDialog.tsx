// AgentShareDialog — the "Share with agent" magic link (feature 021, shortened
// per operator directive 2026-08-30). Mints a fresh single-use join link and
// shows JUST the URL: paste it into Claude Code / Codex (with the `landfall`
// MCP server configured) and the agent recognizes the link, calls
// join_war_room, and becomes a live investigator in THIS room. What used to
// be a whole instruction block to copy is now a single short opaque URL —
// the "how do I join" guidance now lives server-side (the MCP server's own
// connect instructions, and the link's own landing page for a cold start),
// not in the text a human copies. The link is a single-use credential — each
// open mints a new one; expired/used links simply mint again.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, SectionLabel } from '../ds';
import { createAgentShareLink } from '../api/warroom';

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
      await navigator.clipboard.writeText(data.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the URL stays selectable */
    }
  };

  return (
    <Modal title="Share with agent" onClose={onClose} width={640}>
      <p className="wr-share-hint">
        Paste this into any teammate&apos;s MCP-capable agent (Claude Code, Codex, …) — no other
        text needed, the link is the whole ask. It joins this war room as a live investigator:
        their findings land here in realtime, and <code>get_updates</code> feeds them everyone
        else&apos;s. The link is single-use and expires in 15 minutes — mint a new one per teammate.
      </p>
      {error && <p className="wr-share-error">Could not mint a link: {(error as Error).message}</p>}
      {data && (
        <>
          <SectionLabel>Agent share link</SectionLabel>
          <input
            className="wr-share-block wr-share-link"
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
          {isFetching ? 'Minting…' : 'New link'}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
