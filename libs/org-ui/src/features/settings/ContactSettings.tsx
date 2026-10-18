// ContactSettings — the Contact tab of Your settings
// (specs/20261017-oncall-contact-details, FR-004). Loads the member's own
// details, lets them save, and says who can see what.
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import { ContactValidationError, getMyContact, saveMyContact } from '../../api/contact';
import { SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { ContactForm } from '../contact/ContactForm';
import { contactQueryKey } from '../contact/useContactPrompt';
import { draftErrors, draftFrom, toInput, type ContactDraft } from '../contact/model';
import { supportedZones, viewerZone } from '../oncall/zones';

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
  return (
    <section className="card" data-testid="contact-settings">
      <h2>Contact details</h2>
      <p className="muted small">Used when you are on call, so a page reaches you the way you prefer.</p>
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
      {saved && !save.isError && <p className="muted small">Saved.</p>}
      <div style={{ display: 'flex', flexDirection: 'row', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
        <Button variant="primary" disabled={errors.length > 0} busy={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </section>
  );
}
