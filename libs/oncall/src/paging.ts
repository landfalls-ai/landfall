// paging.ts — build a targeted, idempotent Slack paging notification for one
// on-call responder (feature 028, US1). The output maps 1:1 onto the feature-009
// CommsService.draft() input (kind:'page'), so paging rides the EXISTING approval
// gate (draft → human approval → send-at-most-once via the dry-run adapter by
// default). This function performs NO I/O and sends nothing.
//
// SAFETY:
//  • The idempotency key `{incident}:{responder}:{resolutionSeq}` makes paging
//    at-most-once per responder per resolution round (FR-013/SC-007).
//  • The untrusted incident notice (severity/impact/entity) is ESCAPED before it is
//    rendered into the Slack body (FR-014).
//  • The onboarding snippet is passed through VERBATIM from EdgeShareService's fixed
//    template — no user text is interpolated into it here (FR-007).

import type { OutboundDraftInput, PagingInput } from './types';

/** Deterministic, unique per {incident, responder, resolutionSeq}. A rotation change
 * yields a new resolutionSeq → genuinely newly-on-call responders can be paged
 * without re-paging existing ones (FR-013). */
export function pagingIdempotencyKey(incidentId: string, responderId: string, resolutionSeq: number): string {
  return `${incidentId}:${responderId}:${resolutionSeq}`;
}

/**
 * Escape untrusted text so a room/service/impact string can never break Slack
 * formatting or smuggle mrkdwn/control chars into the message. Slack requires `&`,
 * `<`, `>` escaped in message text; we also strip control chars and cap length.
 */
export function escapeUntrusted(raw: unknown, max = 500): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function renderNotice(n: PagingInput['notice']): string {
  const sev = n.severity ? `[${escapeUntrusted(n.severity, 20)}] ` : '';
  const entity = n.entity ? escapeUntrusted(n.entity, 120) : 'an affected service';
  const impact = n.impact ? ` — ${escapeUntrusted(n.impact, 240)}` : '';
  return `${sev}Incident on ${entity}${impact}.`;
}

/**
 * Build the paging notification for one responder. The body contains ALL THREE
 * required elements (SC-003): a human-readable incident notice, the dedicated
 * incident-dashboard link, and the paste-ready agent-onboarding snippet.
 */
export function buildPagingNotification(input: PagingInput): OutboundDraftInput {
  const { incidentId, responder, resolutionSeq, notice, dashboardUrl, onboardingSnippet } = input;
  const idempotencyKey = pagingIdempotencyKey(incidentId, responder.responderId, resolutionSeq);
  // Slack DM target = resolved handle when reachable; otherwise a slack: sentinel
  // carrying the display name so an unmatched responder is surfaced, not dropped.
  const channel =
    responder.slackReachable === 'reachable' && responder.slackHandle
      ? responder.slackHandle
      : `slack:unmatched:${responder.responderId}`;

  const body = [
    `You are on-call (${responder.role}) and have been paged.`,
    renderNotice(notice),
    `Dashboard: ${dashboardUrl}`,
    '',
    'Onboard your own coding agent to this investigation:',
    onboardingSnippet,
  ].join('\n');

  return {
    kind: 'page',
    channel,
    body,
    responderId: responder.responderId,
    idempotencyKey,
    dashboardUrl,
    onboardingSnippet,
  };
}
