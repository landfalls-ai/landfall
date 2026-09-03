// channel-mirror.ts — build the dedicated Slack incident channel's status content
// and decide when it must be refreshed (feature 028, US2). The status text is built
// from the SAME investigation-status projection that drives the `w-status` widget
// (feature 024/026), so the channel and the canvas show one source of truth.
//
// De-dupe (FR-010): `shouldRefresh` compares a stable content hash so an unchanged
// status does NOT re-post. Freeze-on-close (FR-010): a closed incident's status is
// rendered with a final marker and the mirror service stops updating. This module
// performs NO I/O — the real `chat.update` send is gated by feature-009.

import { escapeUntrusted } from './paging';
import { ONCALL_EVENT_TYPES } from './events';
import type { ChannelMirrorState, InvestigationStatus, JoinState, OnCallEvent } from './types';

/** Render the who-is-on-call engagement line for the channel. */
function joinsLine(joins: JoinState[]): string {
  if (!joins || joins.length === 0) return 'On-call: (none resolved)';
  // Every JoinStatus value is named explicitly. `acknowledged` (feature 055) is
  // NOT "not joined": the responder answered this paging round, they just are not
  // in the room yet, and a channel that says "not joined" would read as silence.
  const joinLabel = (join: JoinState['join']) => {
    switch (join) {
      case 'joined-present':
        return 'joined';
      case 'joined-left':
        return 'left';
      case 'acknowledged':
        return 'acknowledged, not yet joined';
      case 'not-joined':
        return 'not joined';
    }
  };
  const label = (j: JoinState) => `${escapeUntrusted(j.displayName, 60)} (${j.role}, ${joinLabel(j.join)})`;
  return `On-call: ${joins.map(label).join(', ')}`;
}

/**
 * The channel's current-status message body. Untrusted investigation text
 * (hypothesis/proposal) is escaped (FR-014). Closed incidents get a final marker so
 * the frozen state reads clearly.
 */
export function buildChannelStatus(status: InvestigationStatus, joins: JoinState[]): string {
  const closed = status.open === false;
  const lines = [
    closed ? 'Incident RESOLVED — final status' : 'Incident status (auto-updated)',
    `Phase: ${escapeUntrusted(status.phase, 60) || 'investigating'}`,
    `Findings so far: ${Number.isFinite(status.findings) ? status.findings : 0}`,
    status.hypothesis ? `Current hypothesis: ${escapeUntrusted(status.hypothesis, 240)}` : 'No confirmed hypothesis yet',
    status.proposal ? `Suggested fix (apply outside Landfall): ${escapeUntrusted(status.proposal, 240)}` : '',
    joinsLine(joins),
  ].filter(Boolean);
  return lines.join('\n');
}

/** Stable, order-independent-of-time content hash (djb2). Excludes any timestamp so
 * an unchanged status yields the SAME hash and does not trigger a redundant post. */
export function statusHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return `h${h.toString(16)}`;
}

/** Refresh only when the content actually changed (FR-010). First-ever mirror
 * (`prevHash` undefined) always refreshes. */
export function shouldRefresh(prevHash: string | undefined, next: string): boolean {
  return prevHash !== statusHash(next);
}

/**
 * Fold the timeline into the current channel-mirror state — the binding
 * (`oncall.channel.bound`) plus the last mirror (`oncall.channel.mirrored`). Returns
 * undefined when no channel has been bound yet.
 */
export function projectChannelMirror(events: OnCallEvent[], incidentOpen = true): ChannelMirrorState | undefined {
  let state: ChannelMirrorState | undefined;
  for (const e of events ?? []) {
    const p = e.payload ?? {};
    if (e.type === ONCALL_EVENT_TYPES.channelBound) {
      const channelRef = String(p.channelRef ?? '');
      if (!channelRef) continue;
      state = { channelRef, created: Boolean(p.created), frozen: !incidentOpen };
    } else if (e.type === ONCALL_EVENT_TYPES.channelMirrored && state) {
      state.lastStatusHash = String(p.statusHash ?? state.lastStatusHash ?? '');
      state.pinnedMessageRef = String(p.pinnedMessageRef ?? state.pinnedMessageRef ?? '');
      state.lastMirroredAt = String(p.at ?? state.lastMirroredAt ?? '');
    }
  }
  if (state) state.frozen = !incidentOpen;
  return state;
}
