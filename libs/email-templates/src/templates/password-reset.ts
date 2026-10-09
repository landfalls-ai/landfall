/**
 * "Reset your password" (feature 037, US5).
 *
 * The calm end of the palette. A reset email reaches two kinds of reader —
 * the one who asked for it, and the one who did not — so the copy has to
 * serve both: an obvious action for the first, and an explicit "doing nothing
 * is safe" for the second.
 */

import { button, dataLine, eyebrow, heading, linkFallback, paragraph, spacer } from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { INK_MUTED } from '../tokens';

export interface PasswordResetInput {
  /** Single-use reset link. */
  resetUrl: string;
  /** Link lifetime, in minutes — must match the token's real TTL. */
  expiresInMinutes: number;
}

export function passwordResetEmail(input: PasswordResetInput): RenderedEmail {
  const validity = `Valid for ${input.expiresInMinutes} minutes · single use`;

  const body =
    eyebrow('Account') +
    heading('Set a new password') +
    paragraph(
      'Choose a new password and you will be signed straight back in. The link works once, and only for this address.',
    ) +
    spacer(6) +
    button('Set a new password', input.resetUrl) +
    spacer(20) +
    dataLine(validity) +
    linkFallback(input.resetUrl) +
    spacer(18) +
    paragraph(
      'Did not ask for this? Ignore this email. Your current password keeps working and the link expires on its own.',
      { size: 13, color: INK_MUTED, margin: '0' },
    );

  const subject = 'Reset your Landfall password';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `Set a new password. The link is good for ${input.expiresInMinutes} minutes.`,
      navLabel: 'Account',
      hero: {
        eyebrow: 'Account',
        heading: 'Get your bearings back.',
        lead:
          'Someone asked to reset the password for this address. If that was you, the link below sets a new one. ' +
          'If it was not, nothing has changed.',
      },
      body,
      footerNote: 'You received this because a password reset was requested for this address.',
    }),
    text: renderText({
      heading: 'Set a new password',
      lines: [
        'Someone asked to reset the password for this address. If that was you,',
        'use the link below to choose a new one, and you will be signed straight',
        'back in. The link works once, and only for this address.',
        '',
        'Did not ask for this? Ignore this email. Your current password keeps',
        'working and the link expires on its own.',
      ],
      url: input.resetUrl,
      urlLabel: 'Set a new password',
      validity,
      footerNote: 'You received this because a password reset was requested for this address.',
    }),
  };
}
