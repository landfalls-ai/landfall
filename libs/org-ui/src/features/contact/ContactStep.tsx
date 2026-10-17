// ContactStep — the invitation page's contact step
// (specs/20261017-oncall-contact-details, FR-003, S1). Shown after the password
// step. "Save" stores the details; "Not now" records a skip so the reminder
// banner is not shown straight after. Either way `onDone` moves on.
import React, { useMemo, useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { saveMyContact, skipMyContact } from '../../api/contact';
import { humanizeApiError } from '../org/apiErrors';
import { supportedZones, viewerZone } from '../oncall/zones';
import { ContactForm } from './ContactForm';
import { draftErrors, draftFrom, toInput, type ContactDraft } from './model';

export function ContactStep({ slug, onDone }: { slug: string; onDone: () => void }): React.ReactElement {
  const zones = useMemo(() => supportedZones(), []);
  const [draft, setDraft] = useState<ContactDraft>(() => draftFrom(null, viewerZone()));
  const [busy, setBusy] = useState<'save' | 'skip' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(): Promise<void> {
    setBusy('save');
    setError(null);
    try {
      await saveMyContact(slug, toInput(draft));
      onDone();
    } catch (err) {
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
      <ContactForm draft={draft} zones={zones} disabled={busy !== null} {...(error ? { notice: error } : {})} onChange={setDraft} />
      <div style={{ display: 'flex', flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Button variant="primary" disabled={busy !== null || draftErrors(draft).length > 0} onClick={() => void save()}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={() => void notNow()}>
          Not now
        </Button>
      </div>
    </div>
  );
}
