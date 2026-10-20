// SeverityControl — 2026-09-28 (room copy and declare). The room header's
// severity chip, and the one place a member sets the incident's severity.
//
// The chip is the control: it shows the severity of record ("SEV2"), or a
// trigger's proposal marked as one ("SEV2 proposed"), or "Set severity" when
// there is neither, and a click opens the four levels. Picking one appends a
// `severity.changed` (human-only on the server, stamped with who did it, and
// shown in the room as a line). Accepting a proposal is picking the proposed
// level. Same compact popover shape as CategoryOverrideControl.
import React from 'react';
import { severityTone } from '../ds';
import {
  INCIDENT_SEVERITIES,
  SEVERITY_HINT,
  severityChip,
  severityChipTitle,
  severityLabel,
} from '../lib/severity';
import { READ_ONLY_HINT } from '../lib/readOnly';

export interface SeverityControlProps {
  /** The severity of record, or null. */
  severity: string | null;
  /** A trigger's proposal (`severity.proposed`), or null. */
  proposedSeverity?: string | null;
  /** Why the proposal said what it did, for the hover text. */
  proposedBasis?: string | null;
  /**
   * What opened the room (`incident.triggered.source`, e.g. `datadog`,
   * `edge-investigation`), so the hover says where a proposal came from
   * instead of assuming an alert. See `proposalOrigin` in lib/severity.ts.
   */
  proposedSource?: string | null;
  /** An archived room shows the chip, with no way to change it. */
  archived?: boolean;
  /** A viewer who may not write: the levels stay in view, disabled, and say why. */
  readOnly?: boolean;
  pending?: boolean;
  /** Already a human sentence (409 → "changed by someone else, refreshed"). */
  error?: string | null;
  onSetSeverity: (severity: string) => void;
  /**
   * `chip` (default): the chip is the control and opens the four levels.
   * `list`: only the four levels, always showing, for the state pill's popover
   * (specs/20261018-ui-overhaul, T036), which is where the chip's job moved.
   */
  layout?: 'chip' | 'list';
}

export function SeverityControl({
  severity,
  proposedSeverity = null,
  proposedBasis = null,
  proposedSource = null,
  archived = false,
  readOnly = false,
  pending = false,
  error,
  onSetSeverity,
  layout = 'chip',
}: SeverityControlProps): React.ReactElement | null {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLSpanElement>(null);
  const chip = severityChip(severity, proposedSeverity);

  React.useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  if (layout === 'list') {
    if (archived) return null;
    return (
      <div className="wr-pick-list" role="group" aria-label="Incident severity" data-testid="severity-list">
        {INCIDENT_SEVERITIES.map((level) => {
          const current = !!severity && level === severity;
          const suggested = !severity && level === proposedSeverity;
          return (
            <button
              key={level}
              type="button"
              className="wr-pick"
              disabled={readOnly || pending || current}
              aria-current={current || undefined}
              title={
                readOnly
                  ? READ_ONLY_HINT
                  : suggested
                    ? severityChipTitle({ value: level, proposed: true }, proposedBasis, proposedSource)
                    : undefined
              }
              onClick={() => onSetSeverity(level)}
            >
              <b>{severityLabel(level)}</b> {SEVERITY_HINT[level]}
              {current ? ' · current' : suggested ? ' · proposed' : ''}
            </button>
          );
        })}
        {pending && <span className="wr-pick-note">Saving…</span>}
        {error && (
          <span className="wr-severity-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }

  const tone = chip && !chip.proposed ? severityTone(chip.value) : 'neutral';
  const classes = ['ds-badge', 'wr-severity-chip'];
  if (tone !== 'neutral') classes.push(`ds-badge--${tone}`);
  if (chip?.proposed) classes.push('wr-severity-chip--proposed');
  if (!chip) classes.push('wr-severity-chip--unset');
  const label = chip ? `${severityLabel(chip.value)}${chip.proposed ? ' proposed' : ''}` : 'Set severity';

  if (archived) {
    if (!chip) return null;
    return (
      <span className={classes.join(' ')} data-testid="severity-chip" title={severityChipTitle(chip, proposedBasis, proposedSource)}>
        {label}
      </span>
    );
  }

  const title = readOnly
    ? READ_ONLY_HINT
    : chip
      ? `${severityChipTitle(chip, proposedBasis, proposedSource)} Click to ${chip.proposed ? 'accept or pick' : 'change'} the severity.`
      : 'No severity yet. Click to set one.';

  return (
    <span className="wr-severity" ref={rootRef} data-ds-layer={open ? '' : undefined}>
      <button
        type="button"
        className={classes.join(' ')}
        data-testid="severity-chip"
        data-proposed={chip?.proposed ? 'true' : undefined}
        disabled={readOnly || pending}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
      >
        {pending ? 'Saving…' : label}
      </button>
      {error && (
        <span className="wr-severity-error" role="alert">
          {error}
        </span>
      )}
      {open && (
        <div className="wr-severity-pop" role="menu" aria-label="Set the incident severity">
          {INCIDENT_SEVERITIES.map((level) => {
            const current = !!severity && level === severity;
            const suggested = !severity && level === proposedSeverity;
            return (
              <button
                key={level}
                type="button"
                role="menuitem"
                className="wr-severity-item"
                disabled={pending || current}
                aria-current={current || undefined}
                onClick={() => {
                  setOpen(false);
                  onSetSeverity(level);
                }}
              >
                <b>{severityLabel(level)}</b> {SEVERITY_HINT[level]}
                {current ? ' · current' : suggested ? ' · proposed' : ''}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
