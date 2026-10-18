// AutonomousModeBanner — feature 20260920-132909 (US2/FR-011).
//
// Autonomous mode's on/off state MUST be visible to everyone in the room
// while it applies, not a hidden or easily-missed setting (FR-011) — this is
// the one banner that makes it so. It never guesses: `isAutonomousModeOn`
// comes straight off `useAdmission()`'s projection, which is itself a pure
// fold over the timeline's `admission.autonomous_mode.{enabled,disabled}`
// events (never inferred from activity, silence, or presence).
//
// 2026-09-28 (room copy and declare): split in two. The banner renders ONLY
// while the mode is on (FR-011 still holds: everyone sees it, at the top of
// the Context tab). The admin's switch for turning it on moved out of the
// default view into `GovernanceSettings`, a disclosure closed by default at
// the bottom of the tab, so the room leads with the human corroboration flow
// (vote on what is waiting, propose what you know) instead of an admin-only
// "Autonomous mode" banner every admin saw first.
//
// specs/20261018-ui-overhaul (T045): the banner keeps its one visible fact, "Autonomous
// mode is on", and its Turn off control; the explanation of what that means is an
// InfoTip beside it (the mode's NAME and state must stay visible, FR-011, but the
// paragraph is help). "Governance settings" gained a link to the organization's
// Settings > Governance, where the room-wide options live.
//
// Enabling is the bar-WEAKENING direction (the same tier as an admin's direct
// admission), so the "Turn on" control renders only for an org admin — a
// non-admin would get a 403 from the server anyway; hiding it here just
// avoids a doomed click, the same pattern the admin admit control in actions.tsx
// already uses. Disabling only ever restores the stricter default, so ANY
// viewer with vote permission can turn it back off.
import React from 'react';

import { Badge, Button, InfoTip, LinkButton } from '../ds';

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

export const AUTONOMOUS_ON_TEXT =
  'Agents are shown the plain observations waiting for a vote, and can accept one on their own once enough of them agree. A person turned this on, and anything accepted this way is marked in its history.';
/** The admin's "Turn on" explanation. Says what agents are shown, because that
 * is part of what switching it on does (2026-09-29). */
export const AUTONOMOUS_ENABLE_TITLE =
  'Let agents accept plain observations on their own while nobody is around. While it is on, every agent in the room is shown the plain observations waiting for a vote so they can agree on them. You can turn it off at any time, and everyone in the room sees that it is on.';
export const AUTONOMOUS_OFF_TEXT =
  'Off: nothing enters the shared context until people in the room corroborate it.';

/** Everyone sees this while autonomous mode is on; nothing while it is off. */
export function AutonomousModeBanner({ isAutonomousModeOn, canVote = true, onDisable }: AutonomousModeBannerProps): React.ReactElement | null {
  if (!isAutonomousModeOn) return null;
  return (
    <div className="gov-autonomous-banner" data-testid="autonomous-mode-banner" data-state="on" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <Badge small tone="warning" title="A person turned this on. It is never switched on by activity or silence.">
        ⚡ Autonomous mode is on
      </Badge>
      <InfoTip label="About autonomous mode" side="bottom">
        {AUTONOMOUS_ON_TEXT}
      </InfoTip>
      <Button variant="ghost" small disabled={!canVote} title={canVote ? 'Turn off autonomous mode' : undefined} onClick={onDisable}>
        Turn off
      </Button>
    </div>
  );
}

/**
 * The admin's autonomous-mode switch, for `GovernanceSettings`. Off: a reason
 * and "Turn on". On: a "Turn off" (the banner at the top offers the same).
 */
export function AutonomousModeSetting({ isAutonomousModeOn, viewerIsAdmin, canVote = true, onEnable, onDisable }: AutonomousModeBannerProps): React.ReactElement | null {
  const [reason, setReason] = React.useState('');
  if (!viewerIsAdmin) return null;
  if (isAutonomousModeOn) {
    return (
      <div className="gov-setting" data-testid="autonomous-mode-setting" data-state="on" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 12 }}>Autonomous mode</b>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          On for this room.
        </span>
        <Button variant="ghost" small disabled={!canVote} onClick={onDisable}>
          Turn off
        </Button>
      </div>
    );
  }
  return (
    <div className="gov-setting" data-testid="autonomous-mode-setting" data-state="off" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <b style={{ fontSize: 12 }}>Autonomous mode</b>
      <span className="ds-muted" style={{ fontSize: 12 }}>
        {AUTONOMOUS_OFF_TEXT}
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
        title={AUTONOMOUS_ENABLE_TITLE}
        onClick={() => onEnable(reason.trim() || undefined)}
      >
        Turn on autonomous mode
      </Button>
    </div>
  );
}

/**
 * The Context tab's settings disclosure: closed by default, at the bottom,
 * admins only (a member has nothing to change here). Holds the switches that
 * change how the room's main context is decided, starting with autonomous mode.
 */
export function GovernanceSettings({
  viewerIsAdmin,
  settingsHref,
  children,
}: {
  viewerIsAdmin: boolean;
  /** Where the organization's Governance settings live (`Settings > Governance`); the link is absent without it. */
  settingsHref?: string;
  children: React.ReactNode;
}): React.ReactElement | null {
  if (!viewerIsAdmin) return null;
  return (
    <details className="gov-settings" data-testid="governance-settings">
      <summary className="gov-settings-summary">Governance settings</summary>
      <div className="gov-settings-body">
        {children}
        {settingsHref && (
          <LinkButton small variant="ghost" href={settingsHref} data-testid="governance-settings-link">
            Open Governance in Settings
          </LinkButton>
        )}
      </div>
    </details>
  );
}

/** Settings > Governance on this host, built the way the lib's own back link to the org dashboard is (`href.org()` plus `&tab=`). */
export function governanceSettingsHref(orgHref: string): string {
  return `${orgHref}${orgHref.includes('?') || orgHref.includes('//') ? '&' : '?'}tab=settings&section=governance`;
}
