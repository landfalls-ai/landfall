// AutonomousModeBanner — feature 20260920-132909 (US2/FR-011).
//
// Autonomous mode's on/off state MUST be visible to everyone in the room
// while it applies, not a hidden or easily-missed setting (FR-011) — this is
// the one banner that makes it so. It never guesses: `isAutonomousModeOn`
// comes straight off `useAdmission()`'s projection, which is itself a pure
// fold over the timeline's `admission.autonomous_mode.{enabled,disabled}`
// events (never inferred from activity, silence, or presence).
//
// Enabling is the bar-WEAKENING direction (the same tier as an admin's direct
// admission), so the "Turn on" control renders only for an org admin — a
// non-admin would get a 403 from the server anyway; hiding it here just
// avoids a doomed click, the same pattern `AdminAdmitControl` in ItemList.tsx
// already uses. Disabling only ever restores the stricter default, so ANY
// viewer with vote permission can turn it back off.
import React from 'react';

import { Badge, Button } from '../ds';

export interface AutonomousModeBannerProps {
  isAutonomousModeOn: boolean;
  /** The viewer is an organization admin — gates the "turn on" control only. */
  viewerIsAdmin: boolean;
  /** The viewer may act in this room at all (FR-007 edge case: a participant
   * with no permission). Gates "turn off" too. */
  canVote?: boolean;
  onEnable: (reason?: string) => void;
  onDisable: () => void;
}

export function AutonomousModeBanner({ isAutonomousModeOn, viewerIsAdmin, canVote = true, onEnable, onDisable }: AutonomousModeBannerProps): React.ReactElement | null {
  const [reason, setReason] = React.useState('');

  if (isAutonomousModeOn) {
    return (
      <div className="gov-autonomous-banner" data-testid="autonomous-mode-banner" data-state="on" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Badge small tone="warning" title="A human explicitly turned this on — never inferred from activity or silence">
          ⚡ Autonomous mode is ON
        </Badge>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          Agents alone may accept a plain observation once enough of them independently agree. Anything they accept this way is marked distinctly in its history.
        </span>
        <Button variant="ghost" small disabled={!canVote} title={canVote ? 'Turn off autonomous mode' : undefined} onClick={onDisable}>
          Turn off
        </Button>
      </div>
    );
  }

  if (!viewerIsAdmin) return null;

  return (
    <div className="gov-autonomous-banner" data-testid="autonomous-mode-banner" data-state="off" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="ds-muted" style={{ fontSize: 12 }}>
        Autonomous mode is off — a human is required for every admission, exactly as today.
      </span>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="reason (optional)"
        aria-label="reason for turning on autonomous mode"
        style={{ fontSize: 12, padding: '2px 6px', minWidth: 160 }}
      />
      <Button
        variant="ghost"
        small
        title="Let agents alone accept plain observations while you're away — you can turn this off at any time"
        onClick={() => onEnable(reason.trim() || undefined)}
      >
        Turn on autonomous mode
      </Button>
    </div>
  );
}
