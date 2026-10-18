// ApplyExternallyForm — suggest-only remediation, 2026-09-28. The inline form
// a person fills in to record that they applied a suggestion OUTSIDE Landfall:
// what they did, and an optional note. It replaced a native `window.prompt`,
// which could not say what it was for, could not show a refusal, and asked for
// a "note" when the thing the record is for is what was actually done.
//
// Landfall never runs or approves anything (constitution v2.0.0, Principle V).
// Nothing here says "approve", "run" or "execute": the person already did the
// work somewhere else, and this only writes down that they did.
//
// Styled like the room's other inline forms (the memory card's Edit body,
// `cards.css`): one bordered block, token colors only, the accept/neutral
// button pair. Used in two places, a suggestion row in the chat and a row of
// the canvas Suggestions section, with the same markup and the same rules.
import React from 'react';
import './cards.css';

/** Kept in step with `@landfall/contracts`' `APPLIED_ACTION_MAX_CHARS` /
 * `APPLIED_NOTE_MAX_CHARS`. This package takes no runtime dependency on the
 * other workspace libraries (see `api/warroom.ts`), so the two numbers are
 * repeated here and the server remains the boundary. */
export const APPLIED_ACTION_MAX = 500;
export const APPLIED_NOTE_MAX = 1000;

export interface AppliedRecord {
  action: string;
  note?: string;
}

/**
 * What the form would submit, or why it cannot. Pure so it is testable here,
 * where the tests render to a string and cannot type into a field.
 */
export function validateAppliedRecord(
  action: string,
  note: string,
): { ok: true; record: AppliedRecord } | { ok: false; error: string } {
  const a = action.trim();
  const n = note.trim();
  if (!a) return { ok: false, error: 'Say what was done, so the room and the record can tell.' };
  if (a.length > APPLIED_ACTION_MAX) return { ok: false, error: `Keep "what was done" under ${APPLIED_ACTION_MAX} characters.` };
  if (n.length > APPLIED_NOTE_MAX) return { ok: false, error: `Keep the note under ${APPLIED_NOTE_MAX} characters.` };
  return { ok: true, record: n ? { action: a, note: n } : { action: a } };
}

/**
 * The control that opens (and closes) the form, the same on a chat suggestion
 * row and a Suggestions row. It stays in place while the form is open, so
 * Cancel or Escape can hand focus back to it.
 */
export const RecordAppliedButton = React.forwardRef<HTMLButtonElement, { open: boolean; onToggle: () => void }>(
  function RecordAppliedButton({ open, onToggle }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className="wr-record-applied"
        aria-expanded={open}
        onClick={onToggle}
        title="Applied outside Landfall, by you or someone else, by hand or with another tool? Record what was done."
      >
        Record as applied
      </button>
    );
  },
);

/** Open/close state for one suggestion's form, returning focus to its button on close. */
export function useApplyForm(): {
  open: boolean;
  toggle: () => void;
  close: () => void;
  buttonRef: React.RefObject<HTMLButtonElement>;
} {
  const [open, setOpen] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  return {
    open,
    toggle: () => setOpen((o) => !o),
    close: () => {
      setOpen(false);
      buttonRef.current?.focus();
    },
    buttonRef,
  };
}

export interface ApplyExternallyFormProps {
  /** The suggestion being recorded, for the form's accessible name. */
  suggestion: string;
  /** Record it. Resolves (or returns) `false` when it was not recorded; any
   * other result closes the form through `onDone`. */
  onSubmit: (record: AppliedRecord) => Promise<boolean> | boolean | void;
  /** Close the form: after a recorded submit, or on Cancel / Escape. */
  onDone: () => void;
  /** Distinguishes the ids of two forms for the same suggestion (chat + canvas). */
  idPrefix?: string;
}

export function ApplyExternallyForm({ suggestion, onSubmit, onDone, idPrefix = 'wr-apply' }: ApplyExternallyFormProps): React.ReactElement {
  const [action, setAction] = React.useState('');
  const [note, setNote] = React.useState('');
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const actionId = `${idPrefix}-action`;
  const noteId = `${idPrefix}-note`;
  const errorId = `${idPrefix}-error`;

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (pending) return;
    const checked = validateAppliedRecord(action, note);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const recorded = await onSubmit(checked.record);
      if (recorded === false) {
        setError('That was not recorded. Try again.');
        return;
      }
      onDone();
    } catch {
      setError('That was not recorded. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      className="wr-card-edit-body wr-apply-form"
      aria-label={`Record as applied outside Landfall: ${suggestion}`}
      data-testid="apply-externally-form"
      noValidate
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone();
        }
      }}
    >
      <div className="wr-apply-form-title">Record that this was applied outside Landfall</div>
      <label className="wr-apply-form-label" htmlFor={actionId}>
        What was done
      </label>
      <input
        id={actionId}
        className="wr-card-edit-title"
        value={action}
        maxLength={APPLIED_ACTION_MAX}
        placeholder="For example: rolled back the deploy from the CI console"
        autoFocus
        // Required, but said in the room's own words (the refusal line below)
        // rather than the browser's native bubble: the form is `noValidate`.
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => {
          setAction(e.target.value);
          if (error) setError(null);
        }}
      />
      <label className="wr-apply-form-label" htmlFor={noteId}>
        Note <span className="ds-muted">(optional)</span>
      </label>
      <textarea
        id={noteId}
        className="wr-card-edit-summary"
        value={note}
        maxLength={APPLIED_NOTE_MAX}
        placeholder="Anything the next person should know: a ticket, a link, what to watch"
        onChange={(e) => setNote(e.target.value)}
      />
      {error && (
        <div id={errorId} className="wr-apply-form-error" role="alert">
          {error}
        </div>
      )}
      <div className="wr-apply-form-actions">
        <button type="submit" className="wr-card-btn wr-card-btn--accept" disabled={pending} aria-busy={pending || undefined}>
          {pending ? 'Recording…' : 'Record'}
        </button>
        <button type="button" className="wr-card-btn" onClick={onDone} disabled={pending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
