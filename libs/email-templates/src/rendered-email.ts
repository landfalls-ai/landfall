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
  /**
   * `url`/`urlLabel` are optional TOGETHER — a caller either supplies both
   * (the URL-block line is rendered) or neither (it is skipped entirely).
   * Omitted by templates with no single discrete URL to highlight separately
   * from `lines` (e.g. a page body that already carries its own links inline
   * as plain text — `incident-page.ts`'s use case).
   */
  url?: string;
  urlLabel?: string;
  /**
   * "Valid for 15 minutes · single use". Omitted for the lifecycle emails,
   * whose links are ordinary pages behind a session rather than single-use
   * credentials — printing a lifetime beside a link that has none would be a
   * lie, and the credential-bearing emails are exactly the ones where the
   * reader needs to know the clock is running.
   */
  validity?: string;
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
    ...(parts.url && parts.urlLabel ? [`${parts.urlLabel}:`, parts.url, ''] : []),
    ...(parts.validity ? [parts.validity, ''] : []),
    '--',
    'Landfall is the moment a storm hits the coast — and the moment a sailor',
    'first sights land after a long crossing. Impact and arrival. The product',
    'lives between those two beats.',
    '',
    parts.footerNote,
    '',
  ].join('\n');
}
