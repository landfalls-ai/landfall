// ResolveControl — feature 20260817-095429 (FR-007/FR-008). The one human
// control that ends (or reopens) an incident. It appends the `status.changed`
// event the backbone already folds, `lib/incidentEnd.ts` already freezes the
// clock on, and the server already emails a resolved notice for: before this
// component NOTHING in the web app sent that event, so every incident stayed
// "open" with a ticking clock (Landfall 51: 14 h after its fix). Rendered in
// the war-room header and on the Status page from the same hook
// (`hooks/useResolveIncident.ts`). Human-only by construction: no MCP tool,
// and the server refuses the event from an edge/guest principal.
import React from 'react';
import { Button } from '../ds';
import { isEndedStatus } from '../lib/incidentEnd';
import { READ_ONLY_HINT } from '../lib/readOnly';

export interface ResolveControlProps {
  status: string | null | undefined;
  /** #1132: an archived (finished demo) room offers neither control. */
  archived?: boolean;
  /** A viewer who may not write: the button stays in view, disabled, and says why. */
  readOnly?: boolean;
  pending?: boolean;
  /** Already a human sentence (409 → "changed by someone else, refreshed"). */
  error?: string | null;
  onResolve: (note?: string) => void;
  onReopen: () => void;
  compact?: boolean;
}

export function ResolveControl({
  status,
  archived = false,
  readOnly = false,
  pending = false,
  error,
  onResolve,
  onReopen,
  compact = false,
}: ResolveControlProps): React.ReactElement | null {
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState('');
  // Escape closes the confirmation. It is marked `data-ds-layer` while open, so a
  // Radix layer around the header yields to it (ds/layers.ts).
  React.useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
  if (archived) return null;
  const ended = isEndedStatus(status);
  return (
    <span className="wr-resolve" data-ds-layer={open && !ended ? '' : undefined}>
      {ended ? (
        <Button
          variant="outline"
          small={compact}
          busy={pending}
          disabled={readOnly}
          onClick={onReopen}
          title={readOnly ? READ_ONLY_HINT : 'Reopen this incident'}
        >
          <span className="wr-act-label">{pending ? 'Reopening…' : '↺ Reopen'}</span>
          <span className="wr-act-icon" aria-hidden="true">
            ↺
          </span>
        </Button>
      ) : (
        <Button
          variant="outline"
          small={compact}
          busy={pending}
          disabled={readOnly}
          onClick={() => setOpen((v) => !v)}
          title={readOnly ? READ_ONLY_HINT : 'Mark this incident resolved'}
        >
          <span className="wr-act-label">{pending ? 'Resolving…' : 'Resolve'}</span>
          <span className="wr-act-icon" aria-hidden="true">
            ✓
          </span>
        </Button>
      )}
      {error && <span className="wr-resolve-error" role="alert">{error}</span>}
      {open && !ended && (
        <div className="wr-resolve-pop" role="dialog" aria-label="Resolve incident">
          <b>Mark this incident resolved?</b>
          <span className="ds-muted">The clock stops, the room stops presenting itself as live, and participants are notified.</span>
          <textarea
            placeholder="Optional note (what fixed it)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
          <div className="wr-resolve-actions">
            <Button variant="outline" small onClick={() => setOpen(false)}>
              Not yet
            </Button>
            <Button
              variant="primary"
              small
              busy={pending}
              onClick={() => {
                onResolve(note.trim() || undefined);
                setOpen(false);
                setNote('');
              }}
            >
              Confirm resolve
            </Button>
          </div>
        </div>
      )}
    </span>
  );
}
