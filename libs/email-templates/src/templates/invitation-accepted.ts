/**
 * "{Name} joined {Org}" — the other half of the invitation.
 *
 * Sent to whoever issued the invitation, when it is redeemed. The smallest
 * email in the set on purpose: it closes a loop that otherwise just goes quiet.
 * Someone invites a colleague and then has no idea whether it worked, which
 * makes them either re-send it or go looking in Settings.
 *
 * It carries no credential and asks for nothing. One fact, one link, done.
 */

import { eyebrow, heading, linkFallback, paragraph, singleLine, spacer, button } from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { INK_MUTED } from '../tokens';

export interface InvitationAcceptedInput {
  /** Link to the organization's member list. */
  membersUrl: string;
  /** The joiner's display name. Never an email address, never a raw id. */
  memberName?: string | null;
  /** The organization's display name, when known. */
  organizationName?: string | null;
}

export function invitationAcceptedEmail(input: InvitationAcceptedInput): RenderedEmail {
  // `memberName` is chosen by the person who joined, so it is untrusted text
  // that reaches a mail header.
  const memberName = singleLine(input.memberName ?? '');
  const organizationName = singleLine(input.organizationName ?? '');
  const who = memberName.length > 0 ? memberName : 'Someone you invited';
  const where = organizationName.length > 0 ? organizationName : 'your organization';

  const body =
    eyebrow('Crew') +
    heading(`${who} is aboard`) +
    paragraph(
      `Your invitation was accepted, so ${who} can now be pulled into any war room in ${where} — and will show up ` +
        'by name in the room, the timeline, and the postmortem.',
    ) +
    spacer(6) +
    button('See your team', input.membersUrl) +
    linkFallback(input.membersUrl) +
    spacer(18) +
    paragraph('No action is needed. This is just so you know the invitation landed.', {
      size: 13,
      color: INK_MUTED,
      margin: '0',
    });

  const subject =
    memberName.length > 0 && organizationName.length > 0
      ? `${memberName} joined ${organizationName}`
      : memberName.length > 0
        ? `${memberName} joined your organization`
        : 'Your invitation was accepted';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `${who} accepted your invitation to ${where}.`,
      navLabel: 'Crew',
      hero: {
        eyebrow: 'One more aboard',
        heading: 'Your crew just grew.',
        lead: `${who} accepted the invitation and joined ${where}.`,
      },
      body,
      footerNote: 'You received this because you sent this invitation.',
    }),
    text: renderText({
      heading: `${who} is aboard`,
      lines: [
        `Your invitation was accepted, so ${who} can now be pulled into any war`,
        `room in ${where} — and will show up by name in the room, the timeline,`,
        'and the postmortem.',
        '',
        'No action is needed. This is just so you know the invitation landed.',
      ],
      url: input.membersUrl,
      urlLabel: 'See your team',
      footerNote: 'You received this because you sent this invitation.',
    }),
  };
}
