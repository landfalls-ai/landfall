// CategoryOverrideControl — 639-incident-classification (epic #639, story
// #643, FR-006/FR-011). The one human control that confirms or overrides an
// incident's classification, mirroring `ResolveControl.tsx`'s popover
// pattern (research.md Decision 7 cites `StageControl.tsx` too as a closer
// structural template for a compact header slot control — both are followed
// here: a compact current-value display plus a small popover of choices,
// composed into `WarRoomHeader`'s `categorySlot`, never a settings screen).
//
// Confirming the current suggestion as-is and overriding it to a different
// category are the SAME action (spec.md Clarifications): picking ANY of the
// three options — including the one already shown — fires the same
// `onSetCategory`. There is no separate "confirm" button.
import React from 'react';
import { Button } from '../ds';
import { incidentCategoryLabel, INCIDENT_CATEGORY_OPTIONS } from '../lib/incidentCategoryLabel';
import { READ_ONLY_HINT } from '../lib/readOnly';

export interface CategoryOverrideControlProps {
  category: string | null;
  confirmed?: boolean;
  /** #1132-style: an archived (finished demo) room offers no control. */
  archived?: boolean;
  /** A viewer who may not write: the choices stay in view, disabled, and say why. */
  readOnly?: boolean;
  pending?: boolean;
  /** Already a human sentence (409 → "changed by someone else, refreshed"). */
  error?: string | null;
  onSetCategory: (category: string) => void;
  compact?: boolean;
  /**
   * `button` (default): a "Classify" / "Confirm" / "Reclassify" button that opens the choices.
   * `list` (specs/20261018-ui-overhaul, T036): only the choices, always showing, for the
   * state pill's popover.
   */
  layout?: 'button' | 'list';
}

export function CategoryOverrideControl({
  category,
  confirmed = false,
  archived = false,
  readOnly = false,
  pending = false,
  error,
  onSetCategory,
  compact = false,
  layout = 'button',
}: CategoryOverrideControlProps): React.ReactElement | null {
  const [open, setOpen] = React.useState(false);
  // Escape closes the list. It is marked `data-ds-layer` while open, so a Radix
  // layer around the header yields to it (ds/layers.ts).
  React.useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
  if (archived) return null;
  if (layout === 'list') {
    return (
      <div className="wr-pick-list" role="group" aria-label="Incident classification" data-testid="category-list">
        {INCIDENT_CATEGORY_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            className="wr-pick"
            disabled={readOnly || pending}
            title={readOnly ? READ_ONLY_HINT : undefined}
            aria-current={option === category ? 'true' : undefined}
            onClick={() => onSetCategory(option)}
          >
            {incidentCategoryLabel(option)}
            {option === category ? (confirmed ? ' · confirmed' : ' · suggested') : ''}
          </button>
        ))}
        {pending && <span className="wr-pick-note">Saving…</span>}
        {error && (
          <span className="wr-category-override-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }
  const buttonLabel = category === null ? 'Classify' : confirmed ? 'Reclassify' : 'Confirm';
  return (
    <span className="wr-category-override" data-ds-layer={open ? '' : undefined}>
      <Button
        variant="outline"
        small={compact}
        busy={pending}
        disabled={readOnly}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={readOnly ? READ_ONLY_HINT : "Confirm or change this incident's classification"}
      >
        {pending ? 'Saving…' : buttonLabel}
      </Button>
      {error && (
        <span className="wr-category-override-error" role="alert">
          {error}
        </span>
      )}
      {open && (
        <div className="wr-category-override-pop" role="menu" aria-label="Set incident classification">
          {INCIDENT_CATEGORY_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitem"
              className="wr-category-override-item"
              disabled={pending}
              aria-current={option === category}
              onClick={() => {
                setOpen(false);
                onSetCategory(option);
              }}
            >
              {incidentCategoryLabel(option)}
              {option === category ? (confirmed ? ' ✓' : ' (suggested)') : ''}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
