// ContactForm — the fields of the on-call contact details
// (specs/20261017-oncall-contact-details), reshaped by specs/20261018-ui-overhaul
// (T070, FR-009 to FR-011, research R13). Pure: a draft and handlers in, markup
// out. Used by Your settings and by the invitation step, so neither states the
// purpose here: the caller does, once.
//
// What stays visible: the phone format, field errors, and "Phone is saved but not
// used yet" (a nothing-was-sent state). The privacy line and the second-email
// explanation are InfoTips beside their labels. The method order is a sortable
// list (drag, or Space and the arrow keys), with no Up and Down buttons.
import React from 'react';
import { Field, InfoTip, Notice, SortableList } from '@landfall/warroom-ui';
import type { ContactFieldErrors, ContactMethod } from '../../api/contact';
import {
  PHONE_FORMAT_HINT,
  PHONE_NOT_YET_NOTE,
  METHOD_LABEL,
  PRIVACY_LINE,
  SECOND_EMAIL_NOTE,
  draftFieldErrors,
  methodItems,
  phoneFirstWithoutNumber,
  reorderMethods,
  type ContactDraft,
} from './model';
import './contact.css';

export interface ContactFormProps {
  draft: ContactDraft;
  zones: readonly string[];
  onChange: (next: ContactDraft) => void;
  disabled?: boolean;
  /** A failure line from the last save. */
  notice?: string;
  /** Messages the server returned for named fields. They win over the quick checks. */
  serverErrors?: ContactFieldErrors;
  /**
   * specs/20261018-ui-overhaul T078: show the reach-me-by order as one line with
   * a "Change order" disclosure instead of the Up and Down list. The invitation
   * step sets it, because a new member is shown the defaults first. Your
   * settings leaves it off.
   */
  collapseOrder?: boolean;
}

export const CONTACT_ORDER_LABEL = 'Reach me by, in this order';

export function ContactForm({ draft, zones, onChange, disabled, notice, serverErrors, collapseOrder }: ContactFormProps): React.ReactElement {
  const errors = { ...draftFieldErrors(draft), ...(serverErrors ?? {}) };
  const zoneOptions = zones.includes(draft.timeZone) || draft.timeZone === '' ? zones : [draft.timeZone, ...zones];
  // The sortable list on its own, or inside the invitation step's "Change order" fold.
  const orderList = (
    <SortableList
      label={CONTACT_ORDER_LABEL}
      items={methodItems(draft.order)}
      disabled={disabled}
      onReorder={(ids) => onChange({ ...draft, order: reorderMethods(draft.order, ids) })}
    />
  );
  return (
    <div className="ct-form" data-testid="contact-form">
      <Field
        label="Mobile number"
        hint={PHONE_FORMAT_HINT}
        info={<InfoTip label="Who can see your number">{PRIVACY_LINE}</InfoTip>}
        error={errors.phone}
      >
        <input
          className="ds-input"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+1 415 555 0100"
          value={draft.phone}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, phone: e.target.value })}
        />
      </Field>

      <Field label="Your time zone" error={errors.timeZone}>
        <select className="ds-select" value={draft.timeZone} disabled={disabled} onChange={(e) => onChange({ ...draft, timeZone: e.target.value })}>
          {zoneOptions.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </Field>

      <div className="ds-field" data-testid="contact-order">
        <div className="ds-field-labelrow">
          <span className="ds-field-label">{CONTACT_ORDER_LABEL}</span>
        </div>
        <div className="ds-field-control">
          {collapseOrder ? (
            <details className="ct-order-more">
              <summary className="ct-order-summary">
                <span>{draft.order.map((m: ContactMethod) => METHOD_LABEL[m]).join(', then ')}</span>
                <span className="ct-order-change">Change order</span>
              </summary>
              {orderList}
            </details>
          ) : (
            orderList
          )}
        </div>
        <Notice tone="info">{PHONE_NOT_YET_NOTE}</Notice>
        {errors.order && (
          <p className="ds-field-error" role="alert">
            {errors.order}
          </p>
        )}
        {phoneFirstWithoutNumber(draft) && <Notice tone="warning">Phone is first, but no number is entered yet.</Notice>}
      </div>

      <Field
        label="Second email, optional"
        info={<InfoTip label="About the second email">{SECOND_EMAIL_NOTE}</InfoTip>}
        error={errors.secondEmail}
      >
        <input
          className="ds-input"
          type="email"
          autoComplete="email"
          value={draft.secondEmail}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, secondEmail: e.target.value })}
        />
      </Field>

      {notice && <Notice tone="danger">{notice}</Notice>}
    </div>
  );
}
