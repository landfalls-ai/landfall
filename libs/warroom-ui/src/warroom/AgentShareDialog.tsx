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

// 2026-09-28 (room copy and declare): a redeemed link acts as whoever created
// it, so this dialog is for connecting YOUR agent, as you. It used to tell the
// viewer to paste it into "any teammate's" agent and "mint a new one per
// teammate", which would have put every teammate's agent in the room under
// the creator's name.
export const AGENT_SHARE_HINT =
  'Paste this link into your own coding agent (Claude Code, Codex, or any agent with MCP). The link is the whole ask, no other text needed. It connects your agent to this room as you: what it shares shows up under your name, and it can read what everyone in the room has shared.';
export const AGENT_SHARE_OWN_LINK =
  'Do not send it to a teammate. Each teammate opens this room in their own browser and creates their own link. The link works once and expires in 15 minutes.';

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
      <p className="wr-share-hint" data-testid="agent-share-hint">
        {AGENT_SHARE_HINT}
      </p>
      <p className="wr-share-hint" data-testid="agent-share-own-link">
        {AGENT_SHARE_OWN_LINK}
      </p>
      {error && <p className="wr-share-error">Could not create a link: {(error as Error).message}</p>}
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
          {isFetching ? 'Creating…' : 'New link'}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
