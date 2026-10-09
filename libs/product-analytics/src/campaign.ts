// campaign.ts: the server half of the campaign-code rule (paid-test
// measurement, 2026-10-06, item M5).
//
// A visit from a campaign link carries up to five codes. The web app keeps them
// in memory for that visit and sends them with the registration request. The
// request body is user input like any other, so core-api validates the codes
// AGAIN here, with the same rule the browsers apply (browser-posture.ts), before
// storing them on the user (`users.signup_campaign`, migration
// 0073_signup_campaign) and stamping them on `signup.completed` and
// `org.created`.
//
// The rule is "keep what is valid, drop the rest, never fail": a registration
// must never be refused because of an analytics field, the same posture the
// server emitter takes (analytics.service.ts, FR-006).

import { CAMPAIGN_KEYS, isCampaignValue, type CampaignCodes } from './browser-posture';

export {
  CAMPAIGN_KEYS,
  CAMPAIGN_VALUE_PATTERN,
  isCampaignKey,
  isCampaignValue,
  parseCampaign,
  type CampaignKey,
  type CampaignCodes,
} from './browser-posture';

/**
 * The valid campaign codes in an untrusted value, or `null` when none survive.
 *
 * Accepts anything (`unknown`): a request body field, or a JSON column read
 * back from the database. Only the five keys are read, only string values that
 * match `CAMPAIGN_VALUE_PATTERN` are kept, and every other key is ignored, so
 * nothing but a campaign code can ever reach storage or an event.
 */
export function sanitizeCampaign(input: unknown): CampaignCodes | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const source = input as Record<string, unknown>;
  const codes: CampaignCodes = {};
  for (const key of CAMPAIGN_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = source[key];
    if (isCampaignValue(value)) codes[key] = value;
  }
  return Object.keys(codes).length > 0 ? codes : null;
}
