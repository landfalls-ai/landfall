// page.ts — on-call paging DRAFT (feature 011). Produces the page text + a
// war-room join link. Sending a page is OUTBOUND → it goes through feature-009's
// approval-gated dry-run comms egress (no real page here; no provider creds wired).

import type { CanonicalTrigger, PageDraft } from './types';

/** Build a paging draft for a newly-opened incident. `baseUrl` is the app origin. */
export function buildPageDraft(trigger: Pick<CanonicalTrigger, 'entity' | 'severity' | 'title'>, incidentId: string, baseUrl = 'https://app.landfall.example.com'): PageDraft {
  const joinUrl = `${baseUrl.replace(/\/$/, '')}/?warroom=1&incident=${encodeURIComponent(incidentId)}`;
  const text = `[${trigger.severity}] ${trigger.title} — ${trigger.entity}. Join the war room: ${joinUrl}`;
  return { entity: trigger.entity, severity: trigger.severity, joinUrl, text };
}
