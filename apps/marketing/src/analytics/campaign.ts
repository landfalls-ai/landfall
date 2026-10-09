// campaign.ts: the campaign tags (utm_*) a visit arrived with, validated once
// and used in three places: the `landing.viewed` event, the links to the app
// (so the server can store the tags with a new account), and the walkthrough
// mailto subject.
//
// Pure and free of `import.meta`, so Jest can load it (see client.ts's header
// for why that matters in this app).
import { CAMPAIGN_KEYS, type CampaignKey, type CampaignProps } from './events';

/** What a campaign value may look like: lowercase letters, digits, dash,
 * underscore and dot, 1 to 64 characters. Every code the paid test plan
 * writes (`poc1-rd-sre-a`, `a-img1`) fits; a platform macro, a pasted URL or
 * anything with a space or capital letter does not, and is dropped rather
 * than repaired. */
export const CAMPAIGN_VALUE_RE = /^[a-z0-9._-]{1,64}$/;

/** UUID-shaped anywhere in a string. Shared with `track()`, which drops such
 * values on every event: an id in a campaign tag would be a per-person key. */
export const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** True when `value` is a string the site will send or forward. */
export function isValidCampaignValue(value: unknown): value is string {
  return typeof value === 'string' && CAMPAIGN_VALUE_RE.test(value) && !UUID_RE.test(value);
}

/** Pure: only the five campaign keys, and only valid values. Nothing else in
 * the query string is ever read (data-model.md section 5). */
export function parseUtmParams(search: string): CampaignProps {
  const params = new URLSearchParams(search);
  const result: CampaignProps = {};
  for (const key of CAMPAIGN_KEYS) {
    const value = params.get(key);
    if (isValidCampaignValue(value)) result[key] = value;
  }
  return result;
}

/** Pure: the valid entries of `campaign`, in the fixed key order. Used where a
 * campaign object comes from somewhere other than `parseUtmParams`, so an
 * unvalidated value can never reach a link. */
export function validCampaignEntries(
  campaign: CampaignProps | undefined,
): Array<[CampaignKey, string]> {
  const entries: Array<[CampaignKey, string]> = [];
  if (!campaign) return entries;
  for (const key of CAMPAIGN_KEYS) {
    const value = campaign[key];
    if (isValidCampaignValue(value)) entries.push([key, value]);
  }
  return entries;
}
