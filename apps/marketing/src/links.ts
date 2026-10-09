// links.ts: pure builders for the page's outbound links. Free of
// `import.meta` (unlike config.ts), so Jest can load it.
import { isValidCampaignValue } from './analytics/campaign';
import type { CampaignProps } from './analytics/events';

export const WALKTHROUGH_SUBJECT = 'Landfall walkthrough';

/**
 * The "Book a walkthrough" mailto. There is no booking tool yet, so the
 * walkthrough is an email to the founder with a fixed subject, so every reply
 * lands in one thread. When the visit came from a campaign with a valid
 * `utm_campaign`, the code rides in the subject, "Landfall walkthrough
 * (poc1-rd-sre-a)", which is how a walkthrough request is counted against the
 * campaign that brought it without any new processor (landing review D6).
 */
export function walkthroughMailto(email: string, campaign?: CampaignProps): string {
  const code = campaign?.utm_campaign;
  const subject = isValidCampaignValue(code)
    ? `${WALKTHROUGH_SUBJECT} (${code})`
    : WALKTHROUGH_SUBJECT;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

/** `href` with one query parameter set, built with the URL API so it composes
 * with any query string already there. Falls back to concatenation only if
 * `href` does not parse as an absolute URL. */
export function withSearchParam(href: string, key: string, value: string): string {
  try {
    const url = new URL(href);
    url.searchParams.set(key, value);
    return url.toString();
  } catch {
    const sep = href.includes('?') ? '&' : '?';
    return `${href}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
}
