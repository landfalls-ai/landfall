// ContactStep — the invitation page's contact step
// (specs/20261017-oncall-contact-details, FR-003, S1). Shown after the password
// step. "Save" stores the details; "Not now" records a skip so the reminder
// banner is not shown straight after. Either way `onDone` moves on.
// `collapseOrder` (specs/20261018-ui-overhaul T078) hides the order controls
// behind "Change order" for a new member.
// specs/20261018-ui-overhaul (T070): the form no longer carries the question, so
// this step shows it as its one line of purpose.
import React, { useMemo, useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { ContactValidationError, saveMyContact, skipMyContact, type ContactFieldErrors } from '../../api/contact';
import { humanizeApiError } from '../org/apiErrors';
import { supportedZones, viewerZone } from '../oncall/zones';
import { ContactForm } from './ContactForm';
import { CONTACT_QUESTION, draftErrors, draftFrom, toInput, type ContactDraft } from './model';

export function ContactStep({ slug, onDone, collapseOrder }: { slug: string; onDone: () => void; collapseOrder?: boolean }): React.ReactElement {
  const zones = useMemo(() => supportedZones(), []);
  const [draft, setDraft] = useState<ContactDraft>(() => draftFrom(null, viewerZone()));
  const [busy, setBusy] = useState<'save' | 'skip' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<ContactFieldErrors | undefined>(undefined);

  async function save(): Promise<void> {
    setBusy('save');
    setError(null);
    setServerErrors(undefined);
    try {
      await saveMyContact(slug, toInput(draft));
      onDone();
    } catch (err) {
      if (err instanceof ContactValidationError) {
        setServerErrors(err.fields);
        setBusy(null);
        return;
      }
      setError(humanizeApiError(err, 'Could not save your contact details.'));
      setBusy(null);
    }
  }
  async function notNow(): Promise<void> {
    setBusy('skip');
    try {
      await skipMyContact(slug);
    } catch {
      // A failed skip only means the reminder shows later; never block joining.
    }
    onDone();
  }

  return (
    <div className="ct-step" data-testid="contact-step">
      {/* The step has no page title above it, so it states its purpose, once. The form does not (specs/20261018-ui-overhaul, T070). */}
      <p className="ct-q">{CONTACT_QUESTION}</p>
      <ContactForm draft={draft} zones={zones} disabled={busy !== null} {...(collapseOrder ? { collapseOrder } : {})} {...(error ? { notice: error } : {})} {...(serverErrors ? { serverErrors } : {})} onChange={(next) => { setDraft(next); setServerErrors(undefined); }} />
      <div style={{ display: 'flex', flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Button variant="primary" disabled={(busy !== null && busy !== 'save') || draftErrors(draft).length > 0} busy={busy === 'save'} onClick={() => void save()}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={() => void notNow()}>
          Not now
        </Button>
      </div>
    </div>
  );
}
