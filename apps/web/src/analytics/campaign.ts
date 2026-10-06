// campaign.ts: the campaign codes this visit arrived with, kept for the
// registration request (paid-test measurement, 2026-10-06, item M5).
//
// The marketing site's "Create your organization" links carry the visit's
// validated campaign codes (utm_source, utm_medium, utm_campaign, utm_content,
// utm_term) next to `lf_v`. This module reads them once, when the app loads,
// and holds them IN MEMORY ONLY, exactly like the `lf_v` visit id: no cookie,
// no localStorage, no sessionStorage. The published privacy notice says the
// public sites write nothing to the device, and the registration screen is the
// first screen of this app a campaign visitor sees, so the same posture holds
// here. The cost is accepted and recorded: a visitor who reloads after the
// address bar lost the codes, or registers on a later visit, is counted as
// unpaid.
//
// Read regardless of whether PostHog is configured: the codes travel with the
// registration request to core-api, which stores them with the account and
// stamps them on the server-side `signup.completed` and `org.created`, and none
// of that depends on the browser analytics client.
//
// Values are validated with the shared rule (posture.ts): anything that is not
// 1 to 64 lowercase letters, digits, dots, dashes or underscores is dropped.
// core-api validates again; this is not the only guard.
import { parseCampaign, type CampaignCodes } from './posture';

let visitCampaign: CampaignCodes | null = null;

/** Reads the visit's campaign codes from the address, once, at app load.
 * Leaves the address untouched: the codes are not identifiers, and keeping
 * them lets a reload on the registration screen still carry them. */
export function rememberVisitCampaign(search?: string): void {
  let query = search;
  if (query === undefined) {
    if (typeof window === 'undefined' || !window.location) return;
    query = window.location.search;
  }
  const codes = parseCampaign(query);
  visitCampaign = Object.keys(codes).length > 0 ? codes : null;
}

/** The visit's validated campaign codes, or `null` when it carried none. */
export function getVisitCampaign(): CampaignCodes | null {
  return visitCampaign ? { ...visitCampaign } : null;
}

/** Test-only reset: module state persists across `it()` blocks. */
export function __resetVisitCampaignForTests(): void {
  visitCampaign = null;
}
