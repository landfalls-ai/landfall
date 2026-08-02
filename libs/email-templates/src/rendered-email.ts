/**
 * What a template hands to the mail transport.
 *
 * Every template returns all three parts together, so a caller cannot send a
 * styled HTML body with a stale subject or — worse — omit the plain-text
 * alternative. The text part is not a formality: a text/plain alternative is
 * what spam filters expect from transactional mail, it is what a screen
 * reader or a terminal client shows, and it is the copy that still delivers
 * the link when a client refuses to render our HTML at all.
 */
export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/**
 * Formats the plain-text part with the same voice as the HTML: a small
 * ASCII masthead, the message, the link on its own line, and the footer note.
 */
export function renderText(parts: {
  heading: string;
  lines: string[];
  url: string;
  urlLabel: string;
  validity: string;
  footerNote: string;
}): string {
  return [
    'LANDFALL',
    'Real-time incident management as a co-op voyage.',
    '',
    parts.heading.toUpperCase(),
    '',
    ...parts.lines,
    '',
    `${parts.urlLabel}:`,
    parts.url,
    '',
    parts.validity,
    '',
    '--',
    'Landfall is the moment a storm hits the coast — and the moment a sailor',
    'first sights land after a long crossing. Impact and arrival. The product',
    'lives between those two beats.',
    '',
    parts.footerNote,
    '',
  ].join('\n');
}
