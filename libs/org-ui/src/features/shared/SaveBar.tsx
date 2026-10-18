// SaveBar — the sticky bar at the bottom of a settings section that has text
// fields to save (specs/20261018-ui-overhaul, T029, research R9). It renders
// nothing until `dirty`: toggles in the same section save at once and never
// show it. Save is the section's one filled button.
import React from 'react';
import { Button } from '@landfall/warroom-ui';
import './layout.css';

interface SaveBarProps {
  dirty: boolean;
  saving?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Replaces the default "You have unsaved changes." */
  message?: string;
}

export function SaveBar({ dirty, saving = false, onSave, onDiscard, message }: SaveBarProps): React.ReactElement | null {
  if (!dirty) return null;
  return (
    <div className="sb-bar" role="group" aria-label="Unsaved changes">
      <p className="sb-message" role="status">
        {message ?? 'You have unsaved changes.'}
      </p>
      <div className="sb-actions">
        <Button variant="outline" small disabled={saving} onClick={onDiscard}>
          Discard changes
        </Button>
        <Button variant="primary" small disabled={saving} aria-busy={saving || undefined} onClick={onSave}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
