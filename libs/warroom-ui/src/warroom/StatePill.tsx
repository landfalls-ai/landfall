// StatePill, specs/20261018-ui-overhaul (T036, research R4, US3).
//
// The room header used to carry four things for one fact: a severity chip, the raw
// status word, a stage word with an advance button, and an "Unclassified" chip with a
// Classify button, plus a LIVE marker. This is the one pill that replaces them:
//
//     SEV3 proposed · Triggered         while the incident is open
//     SEV2 · Resolved                   once it has ended (the status, not a stage)
//
// A pulsing dot sits in the pill while the room is live (the dot is the old LIVE
// marker; the stage word beside it keeps the state readable without colour). The pill
// opens a Popover that hosts the controls, each in its list layout:
//
//   Severity         the four levels, a trigger's proposal marked
//   Stage            the four stages, forward only: only the NEXT one is enabled
//   Classification   security, infra, app
//   a recovered-alert line when the provider reports the alert recovered
//
// On a phone (`compact`) the face is a severity dot and the short severity ("SEV3"): the row has no
// room for "SEV3 proposed · Triggered". The full state is the pill's accessible name and the first line
// of its popover. An ended room still says Resolved or Archived in the face: that is a state of its own,
// not a stage.
//
// The popover renders in place (ds/Popover), so the controls inside it are part of its
// dismiss layer and a string render shows its content. When it would have nothing to say (an
// archived room at a width that keeps the timer in the row) the pill is a plain label, with no
// caret and no `aria-haspopup`, rather than a button that opens an empty panel.
import React from 'react';
import { Popover, StatusDot, severityTone } from '../ds';
import { isEndedStatus } from '../lib/incidentEnd';
import { alertRecoveryText, type AlertRecovery } from '../lib/alertRecovery';
import { severityChip, severityChipTitle, severityLabel } from '../lib/severity';
import type { LifecycleStage } from '../api/incidents';
import { STAGE_LABEL } from './StageControl';
import './StatePill.css';

export interface StatePillTextInput {
  severity?: string | null;
  proposedSeverity?: string | null;
  status?: string | null;
  stage?: LifecycleStage | null;
}

export interface StatePillText {
  /** "SEV3 proposed" (`short`: "SEV3"), or null when no one has set a severity and no trigger proposed one. */
  severity: { text: string; short: string; tone: ReturnType<typeof severityTone>; proposed: boolean } | null;
  /** The stage while the incident is open, the status once it has ended. */
  state: string;
  ended: boolean;
  /** The whole state in words ("SEV3 proposed · Triggered"): the compact pill's name and popover line. */
  full: string;
}

/** "resolved" -> "Resolved". */
function sentenceCase(word: string): string {
  const w = word.trim();
  return w ? `${w.charAt(0).toUpperCase()}${w.slice(1)}` : w;
}

/**
 * What the pill says. Pure, so the header and its tests share one answer.
 * While open the word is the lifecycle stage ("Triggered"); once the incident has
 * ended (`lib/incidentEnd.ts`, which counts archived) it is the status ("Resolved"),
 * so a resolved room never reads as still "Triggered" or "Converging".
 */
export function statePillText({ severity, proposedSeverity, status, stage }: StatePillTextInput): StatePillText {
  const chip = severityChip(severity, proposedSeverity);
  const ended = isEndedStatus(status);
  const state = ended ? sentenceCase(String(status)) : STAGE_LABEL[stage ?? 'triggered'];
  const sev = chip
    ? {
        text: `${severityLabel(chip.value)}${chip.proposed ? ' proposed' : ''}`,
        short: severityLabel(chip.value),
        tone: chip.proposed ? ('neutral' as const) : severityTone(chip.value),
        proposed: chip.proposed,
      }
    : null;
  return { severity: sev, state, ended, full: `${sev ? sev.text : 'No severity'} · ${state}` };
}

export interface StatePillProps extends StatePillTextInput {
  /** The incident is being worked: the pill shows the pulsing dot. */
  live?: boolean;
  /** Why the proposal said what it did, and what opened the room (the severity's hover). */
  proposedSeverityBasis?: string | null;
  proposedSeveritySource?: string | null;
  /** An archived room has nothing to change: the popover shows only what it knows. */
  archived?: boolean;
  /** The controls, in their `layout="list"` form. */
  severitySlot?: React.ReactNode;
  stageSlot?: React.ReactNode;
  categorySlot?: React.ReactNode;
  /** The alert recovered while the room stays open: one line in the popover. */
  recovered?: AlertRecovery | null;
  /** Rendered at the top of the popover: the timer, the self-monitoring note and, on a phone
   * where the row has no room for it, Resolve. */
  before?: React.ReactNode;
  /** Open on first render. For tests and screenshots. */
  defaultOpen?: boolean;
  /** A phone's face: a severity dot and the short severity only. The full state moves into the
   * popover (its first line) and the accessible name. */
  compact?: boolean;
}

/**
 * Whether the popover has anything to show: the header's own lines, a control that applies to this
 * room (severity and classification are closed on an archived one, the stage on any ended one) or
 * the recovered-alert line. Pure, so the header and its tests share one answer.
 */
export function statePillHasBody({
  ended,
  archived,
  hasBefore,
  hasSeverity,
  hasStage,
  hasCategory,
  showRecovered,
}: {
  ended: boolean;
  archived: boolean;
  hasBefore: boolean;
  hasSeverity: boolean;
  hasStage: boolean;
  hasCategory: boolean;
  showRecovered: boolean;
}): boolean {
  return hasBefore || (!archived && hasSeverity) || (!ended && hasStage) || (!archived && hasCategory) || showRecovered;
}

export function StatePill({
  severity,
  proposedSeverity,
  proposedSeverityBasis = null,
  proposedSeveritySource = null,
  status,
  stage,
  live = false,
  archived = false,
  severitySlot,
  stageSlot,
  categorySlot,
  recovered = null,
  before,
  defaultOpen,
  compact = false,
}: StatePillProps): React.ReactElement {
  const text = statePillText({ severity, proposedSeverity, status, stage });
  const chip = severityChip(severity, proposedSeverity);
  const hover = chip ? severityChipTitle(chip, proposedSeverityBasis, proposedSeveritySource) : 'No severity yet';
  const showRecovered = recovered && !text.ended;
  const hasBody = statePillHasBody({
    ended: text.ended,
    archived,
    hasBefore: Boolean(before) || compact,
    hasSeverity: Boolean(severitySlot),
    hasStage: Boolean(stageSlot),
    hasCategory: Boolean(categorySlot),
    showRecovered: Boolean(showRecovered),
  });

  const dotTone = !text.severity || text.severity.tone === 'muted' ? 'neutral' : text.severity.tone;
  const compactFace = (
    <>
      <StatusDot tone={dotTone} pulse={live && !text.ended} />
      <span
        className={`wr-state-sev${text.severity ? (text.severity.proposed ? ' wr-state-sev--proposed' : ` wr-state-sev--${text.severity.tone}`) : ' wr-state-sev--unset'}`}
        data-testid="severity-chip"
        aria-hidden="true"
      >
        {text.severity ? text.severity.short : 'No sev'}
      </span>
      {text.ended && (
        <span className="wr-state-word" aria-hidden="true">
          {text.state}
        </span>
      )}
      <span className="wr-state-sr">
        {live && !text.ended ? 'Live, ' : ''}
        {text.full}
      </span>
    </>
  );
  const face = compact ? compactFace : (
    <>
      {live && !text.ended && (
        <>
          <span className="wr-state-dot" aria-hidden="true" />
          <span className="wr-state-sr">Live, </span>
        </>
      )}
      {text.severity ? (
        <span
          className={`wr-state-sev${text.severity.proposed ? ' wr-state-sev--proposed' : ` wr-state-sev--${text.severity.tone}`}`}
          data-testid="severity-chip"
        >
          {text.severity.text}
        </span>
      ) : (
        <span className="wr-state-sev wr-state-sev--unset">No severity</span>
      )}
      <span className="wr-state-sep"> · </span>
      <span className="wr-state-word">{text.state}</span>
    </>
  );

  if (!hasBody) {
    return (
      <span className="wr-state-pill wr-state-pill--static" data-testid="state-pill" data-ended={text.ended ? 'true' : undefined} title={hover}>
        {face}
      </span>
    );
  }

  return (
    <Popover
      label="Incident state"
      align="start"
      defaultOpen={defaultOpen}
      className="wr-state-pop"
      trigger={
        <button type="button" className={`wr-state-pill${compact ? ' wr-state-pill--compact' : ''}`} data-testid="state-pill" data-ended={text.ended ? 'true' : undefined} title={hover}>
          {face}
          <span className="wr-state-caret" aria-hidden="true" />
        </button>
      }
    >
      <div className="wr-state-body">
        {compact && (
          <p className="wr-state-note wr-state-full" data-testid="state-full">
            {text.full}
          </p>
        )}
        {before}
        {!archived && severitySlot && (
          <section className="wr-state-sec" aria-label="Severity">
            <h3 className="wr-state-h">Severity</h3>
            {severitySlot}
          </section>
        )}
        {!text.ended && stageSlot && (
          <section className="wr-state-sec" aria-label="Stage">
            <h3 className="wr-state-h">Stage</h3>
            {stageSlot}
          </section>
        )}
        {!archived && categorySlot && (
          <section className="wr-state-sec" aria-label="Classification">
            <h3 className="wr-state-h">Classification</h3>
            {categorySlot}
          </section>
        )}
        {showRecovered && (
          <p className="wr-state-note wr-state-recovered" data-testid="state-recovered-line">
            <StatusDot tone="success" /> {alertRecoveryText(recovered)}
          </p>
        )}
      </div>
    </Popover>
  );
}
