/**
 * "Your organization is ready", day 0.
 *
 * Sent once, when an organization is created, to the person who created it.
 *
 * It is deliberately NOT a feature tour. A new organization has no incidents,
 * no team and no connected signals, so the only useful thing this email can do
 * is name the three things that turn an empty workspace into a working one, in
 * the order they actually unblock each other: run the demo (see the product
 * work), connect a source (the agent cannot investigate what it cannot see),
 * invite someone (a war room with one person in it is a text editor).
 *
 * Three steps, one line each. Anything longer competes with the product itself
 * for the reader's first ten minutes, and loses.
 *
 * 2026-10-06 (landing review, conversion-m02 and conversion-05): the closing
 * line used to say no agent could change infrastructure "without a human
 * approving it first", which implies one can once someone approves. Landfall
 * never changes infrastructure and never runs a fix (constitution v2.0.0,
 * suggest only), so it now says that. The guided demo is called what it is,
 * a simulated outage on the hosted sandbox (`DemoSeedService` seeds the
 * synthetic cloudfront-5xx incident). And because the demo's investigation
 * starts only once a coding agent is connected, and somebody who signed up
 * on a phone cannot do that there, the email says to open the link on a
 * laptop.
 */

/** The step the guided demo cannot pass on a phone, and what to do about it. */
export const WELCOME_LAPTOP_LINE =
  'Connecting your coding agent takes a laptop. Open this link there to finish.';

/** Suggest only, in one sentence, after the cost line. */
export const WELCOME_SUGGEST_ONLY_LINE =
  'Landfall never changes your infrastructure and never runs a fix: agents suggest one, and a person applies it in their own tools.';

import {
  button,
  card,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  singleLine,
  spacer,
} from '../components';
import { escapeHtml } from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { FONT_DISPLAY, FONT_MONO, INK, INK_MUTED, SIGNAL } from '../tokens';

export interface WelcomeInput {
  /** Link into the new organization's dashboard. */
  dashboardUrl: string;
  /** The organization's display name, when known. */
  organizationName?: string | null;
}

/** One numbered step. Numbered because these genuinely unblock each other. */
function step(index: number, title: string, body: string): string {
  return (
    `<tr><td valign="top" style="vertical-align:top;padding:0 12px 14px 0;font-family:${FONT_DISPLAY};` +
    `font-size:16px;line-height:1.3;color:${SIGNAL}">${String(index).padStart(2, '0')}</td>` +
    `<td valign="top" style="vertical-align:top;padding:0 0 14px">` +
    `<p style="margin:0 0 2px;font-family:${FONT_DISPLAY};font-size:14px;line-height:1.3;color:${INK}">${escapeHtml(title)}</p>` +
    `<p style="margin:0;font-family:${FONT_MONO};font-size:12px;line-height:1.55;color:${INK_MUTED}">${escapeHtml(body)}</p>` +
    `</td></tr>`
  );
}

export function welcomeEmail(input: WelcomeInput): RenderedEmail {
  const organizationName = singleLine(input.organizationName ?? '');
  const named = organizationName.length > 0;

  const steps =
    `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" ` +
    `style="border-collapse:collapse;width:100%"><tbody>` +
    step(
      1,
      'Run the guided demo',
      'A simulated outage on a hosted sandbox. Nothing in it can touch your systems.',
    ) +
    step(
      2,
      'Connect a signal source',
      'CloudWatch, Datadog, or another source you already run. The agent can only investigate what it can see.',
    ) +
    step(
      3,
      'Invite one teammate',
      'A war room with one person in it is a text editor. Bring whoever you would page first.',
    ) +
    `</tbody></table>`;

  const body =
    eyebrow('Getting under way') +
    heading(named ? `${organizationName} is ready` : 'Your organization is ready') +
    paragraph(
      'Three things turn an empty workspace into one that can actually run an incident. They take about ten ' +
        'minutes together, and they unblock each other in this order.',
    ) +
    card(steps) +
    spacer(20) +
    button('Open your dashboard', input.dashboardUrl) +
    paragraph(escapeHtml(WELCOME_LAPTOP_LINE), { size: 13, color: INK_MUTED, margin: '14px 0 0' }) +
    linkFallback(input.dashboardUrl) +
    spacer(18) +
    paragraph(escapeHtml(`Nothing here needs a credit card. ${WELCOME_SUGGEST_ONLY_LINE}`), {
      size: 13,
      color: INK_MUTED,
      margin: '0',
    });

  const subject = named
    ? `${organizationName} is ready. Here's the 2-minute version.`
    : 'Your Landfall organization is ready.';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: 'Three things that turn an empty workspace into a working war room.',
      navLabel: 'Welcome',
      hero: {
        eyebrow: 'Welcome aboard',
        heading: named ? `${organizationName} has a crew now.` : 'You have a crew now.',
        lead:
          'Landfall is the one war room where your whole crew works from the same live context, from the first ' +
          'alert to the all-clear.',
      },
      body,
      footerNote: 'You received this because you created this organization on Landfall.',
    }),
    text: renderText({
      heading: named ? `${organizationName} is ready` : 'Your organization is ready',
      lines: [
        'Three things turn an empty workspace into one that can actually run an',
        'incident. They unblock each other in this order:',
        '',
        '  01. Run the guided demo. A simulated outage on a hosted sandbox.',
        '      Nothing in it can touch your systems.',
        '  02. Connect a signal source. CloudWatch, Datadog, or another source',
        '      you already run. The agent can only investigate what it can see.',
        '  03. Invite one teammate. A war room with one person in it is a text',
        '      editor. Bring whoever you would page first.',
        '',
        'Nothing here needs a credit card. Landfall never changes your',
        'infrastructure and never runs a fix: agents suggest one, and a person',
        'applies it in their own tools.',
        '',
        // Directly above the URL block `renderText` prints next, so "this
        // link" is the line that follows.
        'Connecting your coding agent takes a laptop. Open this link there to',
        'finish.',
      ],
      url: input.dashboardUrl,
      urlLabel: 'Open your dashboard',
      footerNote: 'You received this because you created this organization on Landfall.',
    }),
  };
}
