// ConnectAgentStep — US3 step 2: the same 021 magic-link/MCP instructions the
// war room's "Share with agent" action already produces, reused unmodified.
// "Connected" is driven by the parent wizard's poll of GET /o/:slug/demo
// (connection.agentConnected — the server-side presence roster), not tracked
// locally, so this component stays purely presentational.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { createAgentShareLink } from '../../api';

export function ConnectAgentStep({
  slug,
  incidentId,
  connected,
}: {
  slug: string;
  incidentId: string;
  connected: boolean;
}): React.ReactElement {
  const linkQuery = useQuery({
    queryKey: ['demo-agent-share-link', slug, incidentId],
    queryFn: () => createAgentShareLink(slug, incidentId),
    enabled: !connected,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [copied, setCopied] = React.useState(false);

  const copy = async (): Promise<void> => {
    if (!linkQuery.data) return;
    try {
      await navigator.clipboard.writeText(linkQuery.data.instructions);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the block stays selectable */
    }
  };

  return (
    <div className="demo-step">
      <h3 className="demo-step-title">2. Connect your coding agent</h3>
      <p className="demo-step-copy">
        Paste this into your own coding agent (Claude Code, Codex, or any agent with MCP). It
        connects your agent to this room as you, so you can ask it to look into the same incident
        your CLI can now see.
      </p>
      {linkQuery.data && (
        <textarea
          className="demo-commands"
          readOnly
          rows={6}
          value={linkQuery.data.instructions}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {linkQuery.isError && (
        // #1241: never surface a raw fetch-error string ("Failed to fetch") —
        // say what didn't happen in product terms, and offer the retry inline.
        <div className="demo-status" role="alert">
          Couldn&apos;t prepare the join instructions just now.{' '}
          <button
            type="button"
            className="demo-retry-btn"
            onClick={() => void linkQuery.refetch()}
            disabled={linkQuery.isFetching}
          >
            {linkQuery.isFetching ? 'Retrying…' : 'Try again'}
          </button>
        </div>
      )}
      <button type="button" className="demo-copy-btn" onClick={() => void copy()} disabled={!linkQuery.data}>
        {copied ? '✓ Copied' : 'Copy instructions'}
      </button>
      <div className={`demo-status${connected ? ' demo-status--ok' : ''}`}>
        {connected ? '✓ Agent joined' : 'Waiting for your agent to join…'}
      </div>
    </div>
  );
}
