// Member sub-tab chips (feature 006 US3) + the "who's doing what" summary.
// The chips ARE the compact live-active roster (the big presence tiles were
// removed as redundant, feature 024): each carries a small initials avatar.
//
// 2026-09-13 (operator directive: "the top bar showing all the connected
// personnel is getting too big"): the filter opens COLLAPSED — one line with a
// people icon — and expands on click to the chips. Departed sessions sit
// behind their own "+N left" toggle even when expanded, so dead sessions never
// crowd the live ones. While someone is speaking in the voice room, their chip
// is the one that lights up (`speakingHumanActorId`).
//
// Feature 20260921-101054 (R16): the counts this line used to carry ("2
// people · 1 agent · 3 left") moved to `RosterStrip`, the row above, which is
// now the roster. This is the FILTER: the chips narrow the feed to one
// investigator's trail, and the voice control lives here. `rosterCounts` is
// kept for the "+N left" toggle and for callers that still read it.
//
// Hues are `var(--hue-N)` tokens (research R17); a hex-alpha suffix on one is
// not a colour, so tints go through `color-mix`.
import React from 'react';
import { initials, participantName } from '../lib/format';
import type { IncidentEvent } from '../api/incidents';
import type { Activity, Presence } from '../api/warroom';
import { useWarroomStore } from './state/warroomStore';
import { agentColor } from './agentColor';
import { chipKey } from './chipKey';
import { useDismiss } from './hooks/useDismiss';
import { projectInvestigators, type RosterEntry } from './investigators';

interface CrewFilterProps {
  presence: Presence[];
  summary: Activity[];
  /** Feature 20260817-095429 (FR-012): the timeline, so the roster survives
   * a participant leaving (live presence drops them; the timeline does not). */
  events?: IncidentEvent[];
  /** The human currently speaking in the voice room, if any. */
  speakingHumanActorId?: string | null;
  /** 2026-09-13 (operator directive): the voice control lives HERE, on the
   * one roster line, not in the incident header.
   * 2026-09-19: no dialog — clicking the mic joins the voice conversation
   * directly (or, once joined, toggles this viewer's own mute). Voice is a
   * human-to-human channel first; there is no recording/transcript UI here
   * (background STT for post-investigation analysis runs unattended). */
  onVoice?: () => void;
  voiceJoined?: boolean;
  voiceMicMuted?: boolean;
  /** 2026-09-14: who is in the voice room right now (actor ids from the media
   * server, this viewer included) and which of them it hears speaking. A
   * person in the voice room with no agent joined is not in the edge roster,
   * so they are shown from here. */
  voiceParticipants?: string[];
  speakingIdentities?: string[];
  /** 2026-09-21 (the room bar): the filter lives INSIDE the one 34px row, so
   * it may not own a row of its own. Compact keeps every behaviour — the same
   * chips, the same "+N left" toggle, the same activity summary and sub-tab
   * note — and moves all of it into a popover anchored to the toggle, closed
   * by Escape or an outside click like the bar's other popovers. */
  compact?: boolean;
  /**
   * specs/20261018-ui-overhaul (T042): the room bar folds the Filter toggle and the voice
   * control away. In this mode the control draws only what must stay on the bar: who is in the
   * voice room, the one who is speaking, the microphone only while it has something to say
   * (`micOnBar`: joined and unmuted, or someone is speaking, so a muted microphone is one click
   * from unmuting when it matters and is otherwise in the people popover), the selected
   * investigator, and the chips' popover once the menu opens it. Implies `compact`.
   */
  viaMenu?: boolean;
}

/** A translucent tint of a participant hue, safe for a `var()` colour. */
export function hueTint(color: string, percent = 14): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * Whether the microphone button is on the room bar (`viaMenu`). Voice auto-joins, so every room has
 * a muted microphone from the start, and a muted red microphone is the loudest item in a bar that
 * has nothing to say. It is drawn while there is something to do with it: the viewer is unmuted
 * (one click mutes), or someone is speaking and a muted viewer may want to answer. Otherwise
 * joining, muting and unmuting are a row of the people popover.
 */
export function micOnBar({
  voiceJoined,
  voiceMicMuted,
  speakingHumanActorId,
  speakingIdentities,
}: {
  voiceJoined: boolean;
  voiceMicMuted: boolean;
  speakingHumanActorId?: string | null;
  speakingIdentities?: readonly string[];
}): boolean {
  if (!voiceJoined) return false;
  return !voiceMicMuted || speakingHumanActorId != null || (speakingIdentities?.length ?? 0) > 0;
}

/** Counts a person once, however many agent sessions they run. */
export function rosterCounts(roster: readonly RosterEntry[]): {
  humans: number;
  agents: number;
  left: number;
} {
  const live = roster.filter((p) => p.state !== 'left');
  const humans = new Set(live.map((p) => p.humanActorId)).size;
  const agents = live.filter((p) => Boolean(p.edgeAgentLabel)).length;
  const left = roster.length - live.length;
  return { humans, agents, left };
}

export function CrewFilter({
  presence,
  summary,
  events = [],
  speakingHumanActorId = null,
  onVoice,
  voiceJoined = false,
  voiceMicMuted = false,
  voiceParticipants = [],
  speakingIdentities = [],
  compact: compactProp = false,
  viaMenu = false,
}: CrewFilterProps): React.ReactElement | null {
  const compact = compactProp || viaMenu;
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  const expanded = useWarroomStore((s) => s.crewExpanded);
  const setExpanded = useWarroomStore((s) => s.setCrewExpanded);
  const [showLeft, setShowLeft] = React.useState(false);
  const collapse = React.useCallback(() => setExpanded(false), [setExpanded]);
  const dismissRef = useDismiss(compact && expanded, collapse);
  // Feature 20260817-095429 (FR-012): every investigator who contributed edge
  // activity, present/away/left — not only whoever is connected right now.
  const roster = React.useMemo(
    () => projectInvestigators(events, presence, Date.now()),
    [events, presence],
  );
  if (roster.length === 0 && summary.length === 0 && !onVoice) return null;

  const counts = rosterCounts(roster);
  // People = everyone with a live agent session OR in the voice room.
  const livePeople = new Set(roster.filter((p) => p.state !== 'left').map((p) => p.humanActorId));
  for (const id of voiceParticipants) livePeople.add(id);
  counts.humans = livePeople.size;
  const nameOf = (id: string): string => {
    const entry = roster.find((p) => p.humanActorId === id);
    return entry ? participantName(entry) : 'someone';
  };
  const live = roster.filter((p) => p.state !== 'left');
  const gone = roster.filter((p) => p.state === 'left');
  const selected = subTab !== 'all' ? roster.find((p) => p.humanActorId === subTab) : undefined;

  const chip = (p: RosterEntry): React.ReactElement => {
    const color = agentColor(p.humanActorId);
    const active = subTab === p.humanActorId;
    const speaking =
      speakingHumanActorId != null && p.humanActorId === speakingHumanActorId && p.state !== 'left';
    // feature 115 (US2 bug fix, research.md R4): keyed by the compound
    // `humanActorId::agentInstanceId` so simultaneous sessions of one person
    // render as distinct rows; clicking any sets the shared humanActorId.
    const sessionKey = chipKey(p.humanActorId, p.agentInstanceId);
    return (
      <button
        key={sessionKey}
        type="button"
        className={`wr-crew-chip${active ? ' wr-crew-chip--active' : ''}${speaking ? ' wr-crew-chip--speaking' : ''}`}
        style={{
          borderColor: color,
          color: active ? '#fff' : color,
          background: active ? color : hueTint(color, 10),
        }}
        onClick={() => setSubTab(p.humanActorId)}
        title={`${p.state === 'present' ? 'Connected now' : p.state === 'away' ? 'Connected, silent' : 'Left the room'}${p.agentInstanceId ? ` · session ${p.agentInstanceId.slice(0, 8)}` : ''}${speaking ? ' · speaking' : ''}`}
        data-state={p.state}
        data-speaking={speaking ? 'true' : undefined}
      >
        <span
          className={`wr-crew-avatar${speaking ? ' wr-crew-avatar--speaking' : ''}`}
          style={{
            background: hueTint(color),
            borderColor: color,
            color,
            opacity: p.state === 'present' ? 1 : 0.5,
          }}
        >
          {initials(participantName(p))}
        </span>
        {participantName(p)}
        {p.kind === 'guest' ? ' (guest)' : ''}
        {p.edgeAgentLabel ? ` · ${p.edgeAgentLabel}` : ''}
        {p.state !== 'present' && <span className="wr-crew-state">{p.state}</span>}
      </button>
    );
  };

  // The count line lived here until 20260921-101054; the roster above owns
  // it now. Only "N left" stays, because departed sessions are not on the
  // roster (it shows who is here) and this is the one door to their trail.
  const countLabel = counts.left ? `Filter · ${counts.left} left` : 'Filter';
  // Whoever is speaking shows on the line itself, expanded or not — that is
  // the one presence signal the room needs at a glance.
  const speaker = speakingHumanActorId
    ? live.find((p) => p.humanActorId === speakingHumanActorId)
    : undefined;

  // The expanded content: the chips, the activity summary and the sub-tab
  // note. In the bar (compact) these sit in a popover anchored to the toggle;
  // full-width they follow the head as they always have.
  const body = expanded ? (
    <>
      <div className="wr-crew-chips">
        <button
          type="button"
          className={`wr-crew-chip${subTab === 'all' ? ' wr-crew-chip--active' : ''}`}
          onClick={() => setSubTab('all')}
        >
          All
        </button>
        {live.map(chip)}
        {gone.length > 0 && (
          <button
            type="button"
            className="wr-crew-chip wr-crew-chip--left-toggle"
            onClick={() => setShowLeft((v) => !v)}
            aria-expanded={showLeft}
            title={showLeft ? 'Hide sessions that left' : 'Show sessions that left'}
          >
            {showLeft ? 'hide' : `+${gone.length}`} left
          </button>
        )}
        {showLeft && gone.map(chip)}
      </div>
      {summary.length > 0 && (
        <div className="wr-activity">
          <b>Who's doing what:</b>{' '}
          {summary.map((s) => `${participantName(s)} ${s.doing}`).join(' · ')}
        </div>
      )}
      {subTab !== 'all' && (
        <div className="wr-subtab-note">
          Showing{' '}
          <b>
            {participantName(roster.find((p) => p.humanActorId === subTab) ?? { kind: 'member' })}
          </b>
          's sub-tab (their edge-agent trail).{' '}
          <button type="button" onClick={() => setSubTab('all')}>
            show all
          </button>
        </div>
      )}
    </>
  ) : null;

  return (
    <div
      className={`wr-crew${compact ? ' wr-crew--compact' : ''}`}
      data-expanded={expanded ? 'true' : 'false'}
      ref={compact ? dismissRef : undefined}
    >
      <div className="wr-crew-head">
        {!viaMenu && (
          <button
            type="button"
            className="wr-crew-toggle"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            aria-haspopup={compact ? 'dialog' : undefined}
            aria-label={expanded ? 'Collapse the investigator filter' : 'Expand the investigator filter'}
            title={expanded ? 'Collapse the investigator filter' : "Filter the feed to one investigator's trail"}
          >
            <span className="wr-crew-icon" aria-hidden="true">
              👥
            </span>
            <span className="wr-crew-count">{countLabel}</span>
            <span className="wr-crew-caret" aria-hidden="true">
              {expanded ? '▾' : '▸'}
            </span>
          </button>
        )}
        {voiceParticipants.length > 0 && (
          <span
            className="wr-crew-voice-people"
            data-testid="crew-voice-people"
            title="In the voice room"
          >
            {voiceParticipants.map((id) => {
              const color = agentColor(id);
              const talking = speakingIdentities.includes(id);
              return (
                <span
                  key={id}
                  className={`wr-crew-avatar${talking ? ' wr-crew-avatar--speaking' : ''}`}
                  style={{ background: hueTint(color), borderColor: color, color }}
                  title={`${nameOf(id)}${talking ? ' · speaking' : ' · in the voice room'}`}
                  data-speaking={talking ? 'true' : undefined}
                >
                  {initials(nameOf(id))}
                </span>
              );
            })}
          </span>
        )}
        {speaker && !expanded && voiceParticipants.length === 0 && (
          <span
            className="wr-crew-speaking"
            title={`${participantName(speaker)} is speaking`}
            data-testid="crew-speaking"
          >
            <span
              className="wr-crew-avatar wr-crew-avatar--speaking"
              style={{
                background: hueTint(agentColor(speaker.humanActorId)),
                borderColor: agentColor(speaker.humanActorId),
                color: agentColor(speaker.humanActorId),
              }}
            >
              {initials(participantName(speaker))}
            </span>
            <span className="wr-crew-speaking-name">{participantName(speaker)}</span>
          </span>
        )}
        {onVoice && (!viaMenu || micOnBar({ voiceJoined, voiceMicMuted, speakingHumanActorId, speakingIdentities })) && (
          <span className="wr-mic-wrap wr-crew-voice">
            <button
              type="button"
              className={`wr-crew-voice-btn${voiceJoined && voiceMicMuted ? ' wr-crew-voice-btn--muted' : ''}`}
              onClick={onVoice}
              aria-pressed={voiceJoined}
              aria-label={
                !voiceJoined
                  ? 'Join the voice conversation'
                  : voiceMicMuted
                    ? 'Muted · click to unmute'
                    : 'In the voice conversation · click to mute'
              }
              title={
                !voiceJoined
                  ? 'Join the voice conversation'
                  : voiceMicMuted
                    ? 'Muted · click to unmute'
                    : 'In the voice conversation · click to mute'
              }
            >
              {voiceJoined && voiceMicMuted ? '🔇' : '🎙'}
            </button>
            {voiceJoined && !voiceMicMuted && (
              <span className="wr-mic-badge" title="In the voice conversation" aria-hidden="true" />
            )}
          </span>
        )}
        {!expanded && selected && (
          <span className="wr-crew-selected">
            {chip(selected)}
            <button
              type="button"
              className="wr-crew-clear"
              onClick={() => setSubTab('all')}
              title="Show everyone's trail"
            >
              show all
            </button>
          </span>
        )}
      </div>
      {body != null &&
        (compact ? (
          <div className="wr-crew-pop" role="dialog" aria-label="Filter the feed" data-testid="crew-filter-pop">
            {body}
          </div>
        ) : (
          body
        ))}
    </div>
  );
}
