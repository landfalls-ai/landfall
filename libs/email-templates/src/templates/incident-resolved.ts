/**
 * "The incident is resolved" — the sailor's landfall.
 *
 * The counterpart to `incident-invite`, and deliberately its mirror: that one
 * opens on Stage 01 (Triggered) in storm colours, this one closes on Stage 04
 * (Landfall) with the sun sprite on the shore teal. The two together are the
 * whole voyage, which is the brand's own argument for why the product exists.
 *
 * It is also the email most likely to be read. It arrives at the moment the
 * room's value is felt, to people who were just in it, and it is what makes
 * the postmortem discoverable at all — the draft exists from the moment the
 * incident closes, and until now nothing ever told anyone so.
 *
 * Everything here is a RECORDED fact — duration, severity as declared, who was
 * in the room — never a claim the agents inferred. The postmortem is where
 * analysis lives, behind a link, where a human reviews it before anyone acts
 * on it. An email that asserted a root cause would be asserting it to
 * stakeholders who cannot see the evidence or the corroboration state.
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
import { ICON_SUN } from '../sprites';
import { INK_MUTED, SHORE } from '../tokens';

export interface IncidentResolvedInput {
  /** Link to this incident's postmortem draft. */
  postmortemUrl: string;
  /** Human-readable incident id, e.g. "Acme 42". Never a UUID. */
  displayId?: string | null;
  /** Incident title, when the timeline has one. */
  title?: string | null;
  /** Severity as declared (e.g. "sev2"). */
  severity?: string | null;
  /** Already-formatted wall-clock duration, e.g. "1h 22m". */
  duration?: string | null;
  /** How many people and agents were in the room. */
  participantCount?: number | null;
}

export function incidentResolvedEmail(input: IncidentResolvedInput): RenderedEmail {
  // Tenant-supplied, and these reach the subject (a mail header) and the
  // plain-text part as well as escaped HTML.
  const displayId = singleLine(input.displayId ?? '');
  const title = singleLine(input.title ?? '', 120);
  const severity = singleLine(input.severity ?? '', 16);
  const duration = singleLine(input.duration ?? '', 32);
  const participants =
    typeof input.participantCount === 'number' && input.participantCount > 0
      ? input.participantCount
      : null;

  // The recorded facts, in the product's own mono voice. Omitted entirely when
  // there is nothing to say — an empty frame reads as a broken email.
  const facts =
    displayId.length > 0 || title.length > 0
      ? transcript(
          [displayId, severity.toUpperCase(), 'RESOLVED']
            .filter((part) => part.length > 0)
            .join(' · '),
          title.length > 0 ? title : 'Resolved.',
        )
      : undefined;

  const ledger = [
    duration.length > 0 ? `Open for ${duration}` : null,
    severity.length > 0 ? `Declared ${severity.toUpperCase()}` : null,
    participants !== null ? `${participants} in the room` : null,
  ].filter((line): line is string => line !== null);

  const body =
    eyebrow('The all-clear') +
    heading('The draft postmortem is ready') +
    paragraph(
      'The timeline is already written — every message, finding, approval and action, in order. The scribe has ' +
        'compiled it into a draft you can edit and publish, so the write-up is a review rather than a blank page.',
    ) +
    (ledger.length > 0 ? ledger.map((line) => dataLine(line)).join('') + spacer(12) : spacer(6)) +
    button('Read the postmortem', input.postmortemUrl) +
    linkFallback(input.postmortemUrl) +
    spacer(18) +
    paragraph(
      'Nothing in the draft is published anywhere until a human reviews it. Corrections made during the incident ' +
        'are carried through, including what the room ruled was wrong.',
      { size: 13, color: INK_MUTED, margin: '0' },
    );

  const subject =
    displayId.length > 0
      ? duration.length > 0
        ? `${displayId} resolved after ${duration}`
        : `${displayId} resolved`
      : 'Your Landfall incident is resolved';

  const heroLead =
    duration.length > 0
      ? `Open for ${duration}. The sea is calm, and the report that closes the loop is already drafted.`
      : 'The sea is calm, and the report that closes the loop is already drafted.';

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `${title.length > 0 ? `${title} — ` : ''}the draft postmortem is ready to review.`,
      navLabel: 'Resolved',
      hero: {
        eyebrow: 'Stage 04 · Landfall',
        heading: 'Land in sight.',
        lead: heroLead,
        sprite: ICON_SUN,
        background: SHORE,
        extra: facts,
      },
      body,
      footerNote: 'You received this because you were in the room for this incident.',
    }),
    text: renderText({
      heading: 'The draft postmortem is ready',
      lines: [
        displayId.length > 0 ? `${displayId} is resolved.` : 'Your incident is resolved.',
        ...(title.length > 0 ? [`Title: ${title}`] : []),
        ...(severity.length > 0 ? [`Severity: ${severity.toUpperCase()}`] : []),
        ...(duration.length > 0 ? [`Open for: ${duration}`] : []),
        ...(participants !== null ? [`In the room: ${participants}`] : []),
        '',
        'The timeline is already written — every message, finding, approval and',
        'action, in order. The scribe has compiled it into a draft you can edit',
        'and publish, so the write-up is a review rather than a blank page.',
        '',
        'Nothing is published until a human reviews it. Corrections made during',
        'the incident are carried through, including what the room ruled was wrong.',
      ],
      url: input.postmortemUrl,
      urlLabel: 'Read the postmortem',
      footerNote: 'You received this because you were in the room for this incident.',
    }),
  };
}
