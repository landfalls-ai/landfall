// ContactBadge and RevealContact — per-name warnings and the admin's
// click-to-reveal (specs/20261017-oncall-contact-details, FR-008, M5, S5).
// The badge holds a reason only. The reveal fetches one person's details on
// demand, and each fetch is an audited read, so nothing is prefetched.
import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { revealMemberContact, type ContactStatusItem } from '../../api/contact';
import { humanizeApiError } from '../org/apiErrors';
import { badgeFor, orderSentence } from './model';
import './contact.css';

export function ContactBadge({ item }: { item: ContactStatusItem | undefined }): React.ReactElement | null {
  const text = badgeFor(item);
  if (!text) return null;
  return (
    <span className="ct-badge" data-testid="contact-badge">
      {text}
    </span>
  );
}

export function RevealContact({ slug, userId, displayName }: { slug: string; userId: string; displayName: string }): React.ReactElement {
  const m = useMutation({ mutationFn: () => revealMemberContact(slug, userId) });
  return (
    <>
      <button
        type="button"
        className="link ct-reveal"
        aria-label={`Show contact details for ${displayName}`}
        disabled={m.isPending}
        onClick={() => m.mutate()}
      >
        {m.isPending ? 'Loading…' : 'Show details'}
      </button>
      {m.isError && (
        <span className="oc-error" role="alert">
          {humanizeApiError(m.error, 'Could not load their contact details.')}
        </span>
      )}
      {m.data && (
        <span className="ct-reveal-card" data-testid="contact-reveal">
          <span>Phone: {m.data.phone ?? 'not given'}</span>
          <span>Time zone: {m.data.timeZone ?? 'not given'}</span>
          <span>Reach by: {m.data.order.length > 0 ? orderSentence(m.data.order) : 'not set'}</span>
          {m.data.secondEmail && <span>Second email: {m.data.secondEmail}</span>}
          <span className="oc-hint">This view was recorded in the audit log.</span>
        </span>
      )}
    </>
  );
}
