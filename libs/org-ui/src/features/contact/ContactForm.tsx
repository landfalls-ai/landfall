// ContactForm — the fields of the on-call contact details
// (specs/20261017-oncall-contact-details). Pure: a draft and handlers in,
// markup out. Used by Your settings and by the invitation step.
import React from 'react';
import { Button } from '@landfall/warroom-ui';
import type { ContactFieldErrors, ContactMethod } from '../../api/contact';
import { moveItem } from '../oncall/model';
import {
  CONTACT_QUESTION,
  METHOD_LABEL,
  PHONE_NOT_YET_NOTE,
  PRIVACY_LINE,
  SECOND_EMAIL_NOTE,
  draftFieldErrors,
  phoneFirstWithoutNumber,
  type ContactDraft,
} from './model';
import '../oncall/oncall.css';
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

export function ContactForm({ draft, zones, onChange, disabled, notice, serverErrors, collapseOrder }: ContactFormProps): React.ReactElement {
  const errors = { ...draftFieldErrors(draft), ...(serverErrors ?? {}) };
  const fieldError = (f: keyof ContactFieldErrors): React.ReactElement | null =>
    errors[f] ? (
      <span className="oc-error" role="alert" data-testid={`contact-error-${f}`}>
        {errors[f]}
      </span>
    ) : null;
  const zoneOptions = zones.includes(draft.timeZone) || draft.timeZone === '' ? zones : [draft.timeZone, ...zones];
  const orderList = (
    <ol className="ct-order" aria-label="Contact order">
      {draft.order.map((m: ContactMethod, i) => (
        <li key={m} className="ct-order-item">
          <span className="ct-order-rank">{i + 1}.</span>
          <span className="ct-order-name">{METHOD_LABEL[m]}</span>
          <Button small variant="outline" aria-label={`Move ${METHOD_LABEL[m]} earlier`} disabled={disabled || i === 0} onClick={() => onChange({ ...draft, order: moveItem(draft.order, i, -1) })}>
            Up
          </Button>
          <Button small variant="outline" aria-label={`Move ${METHOD_LABEL[m]} later`} disabled={disabled || i === draft.order.length - 1} onClick={() => onChange({ ...draft, order: moveItem(draft.order, i, 1) })}>
            Down
          </Button>
        </li>
      ))}
    </ol>
  );
  return (
    <div className="ct-form" data-testid="contact-form">
      <p className="ct-q">{CONTACT_QUESTION}</p>

      <label className="oc-field">
        <span className="oc-label">Mobile number</span>
        <input
          className="oc-input"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+1 415 555 0100"
          value={draft.phone}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, phone: e.target.value })}
        />
        <span className="oc-hint">Start with + and your country code. {PRIVACY_LINE}</span>
        {fieldError('phone')}
      </label>

      <label className="oc-field">
        <span className="oc-label">Your time zone</span>
        <select className="oc-input" value={draft.timeZone} disabled={disabled} onChange={(e) => onChange({ ...draft, timeZone: e.target.value })}>
          {zoneOptions.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {fieldError('timeZone')}
      </label>

      <div className="oc-field">
        <span className="oc-label">Reach me by, in this order</span>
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
        <span className="oc-hint">{PHONE_NOT_YET_NOTE}</span>
        {fieldError('order')}
        {phoneFirstWithoutNumber(draft) && <span className="oc-warn">Phone is first, but no number is entered yet.</span>}
      </div>

      <label className="oc-field">
        <span className="oc-label">Second email, optional</span>
        <input
          className="oc-input"
          type="email"
          autoComplete="email"
          value={draft.secondEmail}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, secondEmail: e.target.value })}
        />
        <span className="oc-hint">{SECOND_EMAIL_NOTE}</span>
        {fieldError('secondEmail')}
      </label>

      {notice && (
        <p className="oc-error" role="alert">
          {notice}
        </p>
      )}
    </div>
  );
}
