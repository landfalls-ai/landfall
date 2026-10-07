/**
 * "You've been invited to a live incident" (feature 037, US3/US4).
 *
 * The one email that arrives mid-outage. It opens on the storm side of the
 * brand — stage 01, Triggered — and its whole job is to get the reader into
 * the room in one tap, so the action sits above the story rather than after
 * it.
 *
 * The incident is identified by its human-readable id ("Acme 42"), never by
 * its UUID (Principle II / feature 024 identity guardrail) — and an email is
 * exactly the wrong place to leak one, since it is forwarded, archived, and
 * indexed outside our control.
 */

import {
  button,
  dataLine,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  singleLine,
  spacer,
  transcript,
} from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { ICON_STORM } from '../sprites';
import { DEEP_SEA, INK_MUTED } from '../tokens';

/**
 * Suggest only, in the invite. 2026-10-06 (landing review follow-up to
 * conversion-m02): it used to say every state-changing action "still waits for
 * a human" and that agents "never write unattended", which implies an agent
 * writes once someone attends. Landfall never runs a fix (constitution v2.0.0;
 * the remediation approve and execute routes answer 410), so it says that.
 */
export const INCIDENT_INVITE_SUGGEST_ONLY_LINE =
  'Landfall never runs a fix. Agents suggest one, and a person applies it in their own tools.';

export interface IncidentInviteInput {
  /** Single-use redeem link into the war room. */
  shareUrl: string;
  /** Human-readable incident id, e.g. "Acme 42". Never a UUID. */
  displayId?: string | null;
  /** Incident title, when the timeline has one yet. */
  title?: string | null;
  /** Severity as declared (e.g. "sev1"). */
  severity?: string | null;
  /** Link lifetime, in minutes — must match the ticket's real TTL. */
  expiresInMinutes: number;
}

export function incidentInviteEmail(input: IncidentInviteInput): RenderedEmail {
  // All three are tenant-supplied and reach the preheader and the plain-text
  // part as well as the escaped HTML, so they are flattened to one bounded
  // line each — a title with a newline in it must not restructure the message.
  const displayId = singleLine(input.displayId ?? '');
  const title = singleLine(input.title ?? '', 120);
  const severity = singleLine(input.severity ?? '', 16);
  const validity = `Valid for ${input.expiresInMinutes} minutes · single use`;

  // The HUD line above the fold: what the room is about, in the mono voice the
  // product itself uses. Omitted entirely when the incident has no title yet —
  // an empty chrome frame reads as a broken email, and a freshly opened
  // incident legitimately has nothing to say.
  const facts =
    displayId.length > 0 || title.length > 0
      ? transcript(
          [displayId, severity.toUpperCase()].filter((part) => part.length > 0).join(' · ') ||
            'Incident',
          title.length > 0 ? title : 'Investigation under way.',
        )
      : undefined;

  const body =
    eyebrow('The room is open') +
    heading('Join the war room') +
    paragraph(
      'Everything is in one place: the live conversation, the agents investigating out loud, and the canvas they are ' +
        'building as they go. Nothing is asked of you before you are in the room.',
    ) +
    spacer(6) +
    button('Open the war room', input.shareUrl) +
    spacer(20) +
    dataLine(validity) +
    linkFallback(input.shareUrl) +
    spacer(18) +
    paragraph(
      INCIDENT_INVITE_SUGGEST_ONLY_LINE,
      { size: 13, color: INK_MUTED, margin: '0' },
    );

  const subject = 'You have been invited to a Landfall incident';
  const heroLead =
    displayId.length > 0
      ? `${displayId} is live and the crew is assembling. This link takes you straight in.`
      : 'An incident is live and the crew is assembling. This link takes you straight in.';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `${title.length > 0 ? `${title}: ` : ''}join the war room. The link is good for ${input.expiresInMinutes} minutes.`,
      navLabel: 'Incident',
      hero: {
        eyebrow: 'Stage 01 · Triggered',
        heading: 'The storm has made landfall.',
        lead: heroLead,
        sprite: ICON_STORM,
        background: DEEP_SEA,
        extra: facts,
      },
      body,
      footerNote:
        'You received this because a member of this incident’s organization invited you into the room.',
    }),
    text: renderText({
      heading: 'Join the war room',
      lines: [
        displayId.length > 0
          ? `${displayId} is live and the crew is assembling.`
          : 'An incident is live and the crew is assembling.',
        ...(title.length > 0 ? [`Title: ${title}`] : []),
        ...(severity.length > 0 ? [`Severity: ${severity.toUpperCase()}`] : []),
        '',
        'The link below takes you straight into the room: the live conversation,',
        'the agents investigating out loud, and the canvas they build as they go.',
        '',
        'Landfall never runs a fix. Agents suggest one, and a person applies it in',
        'their own tools.',
      ],
      url: input.shareUrl,
      urlLabel: 'Open the war room',
      validity,
      footerNote:
        "You received this because a member of this incident's organization invited you into the room.",
    }),
  };
}
