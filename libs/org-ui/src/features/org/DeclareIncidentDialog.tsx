// DeclareIncidentDialog — 2026-09-28 (room copy and declare). "+ Declare
// incident" used to POST an empty body and drop the declarer into an untitled
// room, so every hand-declared room started as "Acme 42" with no name, no
// severity and nothing to tell a teammate who opened the link what it was for.
//
// This asks for the three things a room needs to be useful to the next person
// who opens it: a short name (required), a severity (optional, most people
// know it; "Not sure yet" is a real answer) and what the declarer sees so far
// (optional). They go through the same incident-create call as before
// (`POST /o/:slug/incidents`, now with a body), land on the incident's own
// `incident.opened` together with who declared it, and the room header shows
// the name and the severity from the first render.
//
// specs/20261018-ui-overhaul (T053, review "Declare incident dialog"): the
// subtitle is gone (its one useful sentence is an InfoTip beside the title),
// the two "(optional)" labels are gone (the one required field carries a "*"
// instead), and the description sits behind an "Add details" button, so the
// first view is two fields. Expanding is one way: a typed description is never
// hidden again while it is still going to be sent.
import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Field,
  INCIDENT_SEVERITIES,
  InfoTip,
  Modal,
  SEVERITY_HINT,
  isIncidentSeverity,
  severityLabel,
} from '@landfall/warroom-ui';
import { createIncident, type CreateIncidentInput } from '../../api';
import { href, navigate, orgHost } from '../../host';
import { humanizeApiError, isSessionExpired } from './apiErrors';

/** Mirrors the server contract (`CreateIncidentSchema`, @landfall/contracts). */
export const DECLARE_TITLE_MAX = 200;
export const DECLARE_DESCRIPTION_MAX = 2000;

export interface DeclareForm {
  title: string;
  /** `''` = not sure yet. */
  severity: string;
  description: string;
}

export type DeclareCheck = { ok: true; input: CreateIncidentInput } | { ok: false; error: string };

/**
 * The form's one rule, pure so it is testable without a DOM: a name is
 * required, a severity is kept only when it is one of the four levels, and a
 * blank description is left out rather than sent empty.
 */
export function declareInput(form: DeclareForm): DeclareCheck {
  const title = form.title.replace(/\s+/g, ' ').trim();
  if (!title) return { ok: false, error: 'Add a short name.' };
  if (title.length > DECLARE_TITLE_MAX) {
    return { ok: false, error: `Keep the name under ${DECLARE_TITLE_MAX} characters. Put the rest in the description.` };
  }
  const description = form.description.trim();
  if (description.length > DECLARE_DESCRIPTION_MAX) {
    return { ok: false, error: `Keep the description under ${DECLARE_DESCRIPTION_MAX} characters.` };
  }
  const input: CreateIncidentInput = { title };
  if (isIncidentSeverity(form.severity)) input.severity = form.severity;
  if (description) input.description = description;
  return { ok: true, input };
}

export function DeclareIncidentDialog({
  slug,
  onClose,
  initial,
}: {
  slug: string;
  onClose: () => void;
  /** Test seam / prefill. */
  initial?: Partial<DeclareForm>;
}): React.ReactElement {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [severity, setSeverity] = useState(initial?.severity ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  // The description starts folded away unless one was handed in.
  const [detailsOpen, setDetailsOpen] = useState(Boolean(initial?.description));
  // "Add details" unmounts itself, so focus would fall to the dialog. When the
  // click revealed the field, move focus into it; a description handed in
  // through `initial` must not take focus from the name.
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const revealedByClick = useRef(false);
  useEffect(() => {
    if (detailsOpen && revealedByClick.current) descriptionRef.current?.focus();
  }, [detailsOpen]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = declareInput({ title, severity, description });

  async function submit(e?: React.FormEvent): Promise<void> {
    e?.preventDefault();
    if (submitting) return;
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const incident = await createIncident(slug, check.input);
      navigate(href.warroom(slug, incident.id));
      // Deliberately no `setSubmitting(false)`: the navigation unmounts this,
      // and re-enabling the button for that instant invites a double declare.
    } catch (err) {
      if (isSessionExpired(err)) {
        orgHost().onSessionExpired();
        return;
      }
      setError(humanizeApiError(err, 'Could not declare the incident.'));
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={
        <span className="od-declare-title">
          Declare an incident
          <InfoTip label="About declaring an incident">
            You are recorded as the person who declared it.
          </InfoTip>
        </span>
      }
      label="Declare an incident"
      onClose={submitting ? () => undefined : onClose}
      width={520}
    >
      <form
        className="od-declare"
        data-testid="declare-incident-form"
        onSubmit={(e) => void submit(e)}
        noValidate
      >
        <Field label="What is happening?" required>
          <input
            className="ds-input"
            name="title"
            autoFocus
            required
            maxLength={DECLARE_TITLE_MAX}
            placeholder="e.g. Checkout errors on /pay"
            value={title}
            disabled={submitting}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Severity">
          <select
            className="ds-select"
            name="severity"
            value={severity}
            disabled={submitting}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="">Not sure yet</option>
            {INCIDENT_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {severityLabel(s)} · {SEVERITY_HINT[s]}
              </option>
            ))}
          </select>
        </Field>
        {detailsOpen ? (
          <Field label="What you see so far">
            <textarea
              ref={descriptionRef}
              className="ds-textarea"
              name="description"
              rows={3}
              maxLength={DECLARE_DESCRIPTION_MAX}
              placeholder="e.g. 5xx on /pay since 14:02, started after the 13:55 deploy"
              value={description}
              disabled={submitting}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        ) : (
          <button
            type="button"
            className="od-declare-more"
            disabled={submitting}
            onClick={() => {
              revealedByClick.current = true;
              setDetailsOpen(true);
            }}
          >
            <span aria-hidden="true">+ </span>Add details
          </button>
        )}
        {error && (
          <p className="ds-error" role="alert">
            {error}
          </p>
        )}
        <div className="od-declare-actions">
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!check.ok} busy={submitting}>
            {submitting ? 'Declaring…' : 'Declare incident'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
