// ContactSettings — the Contact tab of Your settings
// (specs/20261017-oncall-contact-details, FR-004), reshaped by
// specs/20261018-ui-overhaul (T070). Loads the member's own details and lets them
// save. The purpose is the heading, stated once; who can see the number is an
// InfoTip in the form. Save is off until something changed, except for a person
// who has saved nothing yet: saving the defaults is how they say "this is fine".
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import { ContactValidationError, getMyContact, saveMyContact } from '../../api/contact';
import { SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { ContactForm } from '../contact/ContactForm';
import { contactQueryKey } from '../contact/useContactPrompt';
import { CONTACT_QUESTION, draftErrors, draftFrom, draftsEqual, toInput, type ContactDraft } from '../contact/model';
import { supportedZones, viewerZone } from '../oncall/zones';
import { SectionHeader } from '../shared/SectionHeader';
import './yourSettings.css';

export function ContactSettings({ slug }: { slug: string }): React.ReactElement {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: contactQueryKey(slug), queryFn: () => getMyContact(slug), staleTime: 60_000, refetchOnWindowFocus: false });
  const zones = useMemo(() => supportedZones(), []);
  const [draft, setDraft] = useState<ContactDraft>(() => draftFrom(null, viewerZone()));
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(draftFrom(q.data, viewerZone()));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => saveMyContact(slug, toInput(draft)),
    onSuccess: async (next) => {
      qc.setQueryData(contactQueryKey(slug), next);
      setSaved(true);
    },
  });
  if (q.isLoading) return <SkeletonLines count={3} />;
  const errors = draftErrors(draft);
  const validation = save.error instanceof ContactValidationError ? save.error : null;
  const dirty = !draftsEqual(draft, draftFrom(q.data ?? null, viewerZone()));
  const nothingSavedYet = !q.data?.configured;
  return (
    <section className="card ys-card" data-testid="contact-settings">
      <SectionHeader title={CONTACT_QUESTION} />
      <ContactForm
        draft={draft}
        zones={zones}
        disabled={save.isPending}
        onChange={(next) => {
          setDraft(next);
          setSaved(false);
          if (save.isError) save.reset();
        }}
        {...(validation ? { serverErrors: validation.fields } : {})}
        {...(save.isError && !validation ? { notice: humanizeApiError(save.error, 'Could not save your contact details.') } : {})}
      />
      <div className="ys-actions">
        {saved && !save.isError && (
          <span className="ys-saved" role="status">
            Saved.
          </span>
        )}
        <Button variant="primary" disabled={errors.length > 0 || !(dirty || nothingSavedYet)} busy={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </section>
  );
}
