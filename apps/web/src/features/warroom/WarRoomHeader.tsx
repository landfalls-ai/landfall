// Feature 031: the CLEAN, minimal war-room top bar. Its only informational
// content is the human-readable incident id ("{org name} {number}", e.g.
// "Acme 42") — the raw incident UUID is NEVER shown (identity guardrail,
// feature 024). Everything that used to crowd this bar (nav links, Share/Voice/
// Start actions, elapsed, severity/status) has moved into the right-edge
// SideMenu. The bar keeps only chrome affordances: brand, a LIVE marker, and the
// connected-user icon (passed in as `userSlot`).
import React from 'react';
import { Badge, Brand } from '../../ds';

interface WarRoomHeaderProps {
  /** Human-readable incident id — the ONLY informational text on the bar. */
  displayId: string;
  /** Show the LIVE marker (an incident is being worked). */
  live?: boolean;
  /**
   * Feature 040 (FR-015): this incident is about Landfall's own infrastructure,
   * not a customer's — badged right next to the id so it's distinguishable at
   * a glance, without reintroducing the operational detail (severity/status)
   * that 031 deliberately moved into the side menu.
   */
  selfMonitoring?: boolean;
  /** The connected-user icon (wired at the page level). */
  userSlot?: React.ReactNode;
}

export function WarRoomHeader({
  displayId,
  live = true,
  selfMonitoring = false,
  userSlot,
}: WarRoomHeaderProps): React.ReactElement {
  return (
    <header className="wr-header">
      <Brand />
      {live && (
        <span className="wr-live">
          <span className="wr-live-dot" /> LIVE
        </span>
      )}
      <span className="ds-divider-v" />
      <div className="wr-title" title={displayId}>
        {displayId}
      </div>
      {selfMonitoring && (
        <Badge
          small
          tone="neutral"
          title="This incident is about Landfall's own infrastructure, not a customer incident"
        >
          Self-monitoring
        </Badge>
      )}
      <div className="wr-header-right">{userSlot}</div>
    </header>
  );
}
