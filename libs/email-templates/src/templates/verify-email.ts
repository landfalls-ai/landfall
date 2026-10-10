/**
 * "Confirm your email address" (specs/20261010-cost-guardrails, signup protection).
 *
 * Sent when someone registers with a password. It proves the address is theirs, which is what lets
 * Landfall spend money on AI for the incidents they run. Like the password reset it reaches two kinds
 * of reader, the person who just signed up and a person whose address was typed by someone else, so it
 * says plainly that doing nothing is safe.
 */

import { button, dataLine, eyebrow, heading, linkFallback, paragraph, spacer } from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { INK_MUTED } from '../tokens';

export interface VerifyEmailInput {
  /** Single-use confirmation link. */
  verifyUrl: string;
  /** Link lifetime, in hours. Must match the token's real TTL. */
  expiresInHours: number;
}

export function verifyEmailEmail(input: VerifyEmailInput): RenderedEmail {
  const validity = `Valid for ${input.expiresInHours} hours · single use`;

  const body =
    eyebrow('Account') +
    heading('Confirm your email address') +
    paragraph(
      'One tap confirms this address is yours. Until you do, your incidents open and your war room works, but the AI investigators stay switched off.',
    ) +
    spacer(6) +
    button('Confirm my email', input.verifyUrl) +
    spacer(20) +
    dataLine(validity) +
    linkFallback(input.verifyUrl) +
    spacer(18) +
    paragraph(
      'Did not sign up? Ignore this email. Nothing is turned on for an address that is never confirmed, and the link expires on its own.',
      { size: 13, color: INK_MUTED, margin: '0' },
    );

  const subject = 'Confirm your Landfall email address';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `Confirm this address to turn on the AI investigators. The link is good for ${input.expiresInHours} hours.`,
      navLabel: 'Account',
      hero: {
        eyebrow: 'Account',
        heading: 'One tap to finish.',
        lead:
          'Someone registered a Landfall account with this address. If that was you, the link below confirms it. ' +
          'If it was not, nothing has changed.',
      },
      body,
      footerNote: 'You received this because an account was registered with this address.',
    }),
    text: renderText({
      heading: 'Confirm your email address',
      lines: [
        'Someone registered a Landfall account with this address. If that was you,',
        'use the link below to confirm it. Until you do, your incidents open and',
        'your war room works, but the AI investigators stay switched off.',
        '',
        'Did not sign up? Ignore this email. Nothing is turned on for an address',
        'that is never confirmed, and the link expires on its own.',
      ],
      url: input.verifyUrl,
      urlLabel: 'Confirm my email',
      validity,
      footerNote: 'You received this because an account was registered with this address.',
    }),
  };
}
