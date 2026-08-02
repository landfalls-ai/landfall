/**
 * "You've been invited to an organization" (feature 001, US3).
 *
 * This is usually the first Landfall surface a new person ever sees — the
 * invitation arrives before the account does — so it carries the brand's
 * crew framing rather than a bare link.
 */

import {
  button,
  dataLine,
  escapeHtml,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  singleLine,
  spacer,
} from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { INK_MUTED } from '../tokens';

export interface OrganizationInvitationInput {
  /** Single-use accept link. */
  acceptUrl: string;
  /** Organization display name, when known. */
  organizationName?: string | null;
  /** Role key the invitee is being granted (e.g. `admin`). */
  role?: string | null;
  /** Link lifetime, in days — must match the token's real TTL. */
  expiresInDays: number;
}

export function organizationInvitationEmail(input: OrganizationInvitationInput): RenderedEmail {
  // The org name is tenant-supplied and reaches the SUBJECT, which is a mail
  // header rather than HTML — a different injection model that escapeHtml does
  // not address. `singleLine` strips control characters and clamps the length.
  const org = singleLine(input.organizationName ?? '');
  const crew = org.length > 0 ? org : 'a team';
  const validity = `Valid for ${input.expiresInDays} ${input.expiresInDays === 1 ? 'day' : 'days'} · single use`;

  const roleLine =
    input.role && input.role.trim().length > 0
      ? `You'll join as <strong>${escapeHtml(input.role.trim())}</strong>.`
      : '';

  const body =
    eyebrow('The invitation') +
    heading('Accept your invitation') +
    paragraph(
      `${escapeHtml(crew === 'a team' ? 'A team' : crew)} uses Landfall to run incidents: one live war room where the crew and its AI agents ` +
        `investigate together, on the same shared context. ${roleLine}`,
    ) +
    spacer(6) +
    button('Accept invitation', input.acceptUrl) +
    spacer(20) +
    dataLine(validity) +
    linkFallback(input.acceptUrl) +
    spacer(18) +
    paragraph(
      'If you were not expecting this, you can safely ignore this email — nothing happens until you accept.',
      {
        size: 13,
        color: INK_MUTED,
        margin: '0',
      },
    );

  return {
    subject:
      org.length > 0
        ? `You have been invited to ${org} on Landfall`
        : 'You have been invited to Landfall',
    html: renderEmail({
      subject:
        org.length > 0
          ? `You have been invited to ${org} on Landfall`
          : 'You have been invited to Landfall',
      preheader: `Accept your invitation to ${crew} — the link is good for ${input.expiresInDays} days.`,
      navLabel: 'Invitation',
      hero: {
        eyebrow: 'Your crew',
        heading: org.length > 0 ? `Join ${org} on Landfall.` : 'Join your crew on Landfall.',
        lead:
          'Every incident is a voyage. You have been invited aboard — humans and agents crewing the same ship, ' +
          'from the first alert to the all-clear.',
      },
      body,
      footerNote: 'You received this because someone invited you to a Landfall organization.',
    }),
    text: renderText({
      heading: `Join ${crew} on Landfall`,
      lines: [
        `You have been invited to join ${crew} on Landfall — real-time incident`,
        'management as a co-op voyage, where humans and AI agents crew the same',
        'war room from the first alert to the all-clear.',
        ...(input.role ? ['', `You will join as ${input.role}.`] : []),
        '',
        'If you were not expecting this, you can safely ignore this email —',
        'nothing happens until you accept.',
      ],
      url: input.acceptUrl,
      urlLabel: 'Accept your invitation',
      validity,
      footerNote: 'You received this because someone invited you to a Landfall organization.',
    }),
  };
}
