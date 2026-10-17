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

import type { ContactChoice, ContactMethod, OnCallResponder, OutboundDraftInput, PagingContact, PagingInput } from './types';

/** Deterministic, unique per {incident, responder, resolutionSeq}. A rotation change
 * yields a new resolutionSeq → genuinely newly-on-call responders can be paged
 * without re-paging existing ones (FR-013). */
export function pagingIdempotencyKey(incidentId: string, responderId: string, resolutionSeq: number): string {
  return `${incidentId}:${responderId}:${resolutionSeq}`;
}

/**
 * The at-most-once key for an ESCALATION page (task #470, story #210): the
 * ordinary paging key plus the chain level it was sent at.
 *
 * Built by extending `pagingIdempotencyKey` rather than by inventing a parallel
 * scheme, so the two can never disagree about what identifies a page.
 *
 * The level has to be in the key. Escalation pages the same round repeatedly as
 * it walks the chain, so without it every level after the first would collide
 * with level 1's key and be suppressed as a duplicate — escalation would send
 * exactly one page and then silently stop, which is the failure mode this whole
 * story exists to prevent. With it, a re-page at a NEW level is a new send while
 * a replayed sweep tick at a level already paged is still a duplicate, which is
 * what lets the sweep run on any replica and overlap with itself safely.
 *
 * The `:L` marker keeps an escalation key structurally distinct from a plain
 * paging key, so a level-1 escalation page can never collide with the original
 * unescalated page to the same responder in the same round.
 *
 * `chainId` (added epic #640, senior design review M1 — research.md R0):
 * optional, appended as a `:C{chainId}` suffix when supplied. Without it, a
 * responder who happens to sit at level 1 of BOTH the org's default chain and
 * a category-mapped chain would compute the IDENTICAL key for both chains'
 * level-1 pages — the second `sendEscalationPage` call would see the first
 * chain's page already drafted and return `drafted-only` without ever
 * recording an `oncall.escalation.paged` event for the NEW chain, which would
 * then look "never attempted" forever (a silent, no-progress retry loop on
 * every sweep tick). Deliberately omitted (byte-identical key) for an
 * `org-fallback` page — the only chain source any incident has ever actually
 * used before this feature (research.md R2) — so this fix cannot change the
 * key format of any already-in-flight incident's escalation at deploy time.
 */
export function escalationIdempotencyKey(
  incidentId: string,
  responderId: string,
  resolutionSeq: number,
  level: number,
  chainId?: string,
): string {
  const base = `${pagingIdempotencyKey(incidentId, responderId, resolutionSeq)}:L${level}`;
  return chainId === undefined ? base : `${base}:C${chainId}`;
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

/** The Slack/email target a page to this responder is addressed to. A responder
 * with neither a reachable Slack handle nor an email gets the `slack:unmatched:`
 * sentinel so the page is surfaced as undeliverable, never silently dropped. */
function pagingChannelOf(responder: OnCallResponder): string {
  return responder.slackReachable === 'reachable' && responder.slackHandle
    ? responder.slackHandle
    : responder.email
      ? `email:${responder.email}`
      : `slack:unmatched:${responder.responderId}`;
}

/** Today's order among the methods Landfall can deliver. Appended after a saved
 * order so a method the person left out is still tried (plan.md S4). */
const DELIVERABLE_DEFAULT_ORDER: ContactMethod[] = ['slack', 'email'];

/**
 * The channel a contact-ordered page goes to (specs/20261017-oncall-contact-details,
 * FR-009/FR-010, plan.md R5/S4). Walks the saved order, then any deliverable
 * method missing from it in today's order:
 *  - slack: the matched handle, when the responder is reachable in Slack;
 *  - email: the account email, then the second email;
 *  - phone: never delivered yet, skipped and noted.
 * Nobody usable falls back to the same `slack:unmatched:` sentinel as before.
 */
function contactOrderedChannel(responder: OnCallResponder, contact: PagingContact): { channel: string; choice: ContactChoice } {
  const walk: ContactMethod[] = [...contact.order];
  for (const m of DELIVERABLE_DEFAULT_ORDER) if (!walk.includes(m)) walk.push(m);
  const preferred: ContactMethod = contact.order[0] ?? walk[0];
  let skippedPhone = false;
  const choice = (used: ContactChoice['used']): ContactChoice => ({ preferred, used, ...(skippedPhone ? { note: 'phone-unsupported' as const } : {}) });
  for (const method of walk) {
    if (method === 'phone') {
      skippedPhone = true;
      continue;
    }
    if (method === 'slack' && responder.slackReachable === 'reachable' && responder.slackHandle) {
      return { channel: responder.slackHandle, choice: choice('slack') };
    }
    if (method === 'email') {
      const address = responder.email || contact.secondEmail;
      if (address) return { channel: `email:${address}`, choice: choice('email') };
    }
  }
  return { channel: `slack:unmatched:${responder.responderId}`, choice: choice('none') };
}

/**
 * Where a message to this responder can actually be delivered, or that it
 * cannot be (specs/20261017-103618-handoff-brief). The same choice the paging
 * notification makes, with the `slack:unmatched:` sentinel read as unreachable
 * rather than as a channel, so a caller can decide BEFORE drafting anything.
 *
 * `contact` (specs/20261017-oncall-contact-details, plan.md M3): the person's
 * saved order. Without it the result is exactly what it always was; with it
 * the result also carries `contactChoice` (kinds only) for the drafted record.
 */
export function responderChannel(
  responder: OnCallResponder,
  contact?: PagingContact,
):
  | { channel: string; kind: 'slack' | 'email'; contactChoice?: ContactChoice }
  | { unreachable: true; contactChoice?: ContactChoice } {
  if (!contact) {
    const channel = pagingChannelOf(responder);
    if (channel.startsWith('slack:unmatched:')) return { unreachable: true };
    return { channel, kind: channel.startsWith('email:') ? 'email' : 'slack' };
  }
  const { channel, choice } = contactOrderedChannel(responder, contact);
  if (choice.used === 'none') return { unreachable: true, contactChoice: choice };
  return { channel, kind: choice.used, contactChoice: choice };
}

/**
 * Build the paging notification for one responder. The body contains ALL THREE
 * required elements (SC-003): a human-readable incident notice, the dedicated
 * incident-dashboard link, and the paste-ready agent-onboarding snippet — plus,
 * when the caller minted one, the one-click acknowledgement link for this
 * responder and this round (feature 055, FR-002).
 */
export function buildPagingNotification(input: PagingInput): OutboundDraftInput {
  const { incidentId, responder, resolutionSeq, notice, dashboardUrl, onboardingSnippet, ackUrl, routedPolicy, contact } = input;
  const idempotencyKey = pagingIdempotencyKey(incidentId, responder.responderId, resolutionSeq);
  // Slack DM target = resolved handle when reachable; a Slack-unreachable
  // responder with a known email pages by real email instead (epic #197,
  // research.md R5) — the "paging fallback for tenants without Slack" this
  // feature closes; a responder with NEITHER still gets the slack: sentinel
  // carrying the display name, so an unreachable responder is surfaced, never
  // silently dropped (FR-007).
  //
  // A saved contact order (specs/20261017-oncall-contact-details) picks the
  // channel instead, and the choice is returned as `contactChoice` (kinds only).
  // Without one, this is the same call it always was.
  const ordered = contact ? contactOrderedChannel(responder, contact) : undefined;
  const channel = ordered ? ordered.channel : pagingChannelOf(responder);

  // The acknowledgement link comes FIRST among the actions when present: this
  // message exists to stop a page going unanswered, and answering it is one tap
  // (feature 055, FR-002). Reading the dashboard is the follow-up, not the ask.
  //
  // `ackUrl` and `dashboardUrl` are both interpolated verbatim, NOT through
  // `escapeUntrusted` — they are Landfall-constructed URLs (config base + path +
  // a minted token), the same class as `dashboardUrl` has always been here, and
  // the only untrusted text in this function is the incident notice. Escaping a
  // URL would corrupt it (`&` → `&amp;`) rather than protect anything.
  // Epic #640, FR-009/research.md R6: gated on `routedPolicy.category` being
  // PRESENT, not on `chainSource === 'provider-policy'` alone (senior design
  // review nit) — a future, category-agnostic default-policy branch is also
  // `'provider-policy'`-sourced but has no classification reason to report.
  const routedLine = routedPolicy?.category
    ? [`Routed to the "${escapeUntrusted(routedPolicy.category, 60)}" escalation policy (${routedPolicy.policyRef}) based on this incident's classification.`]
    : [];

  const body = [
    `You are on-call (${responder.role}) and have been paged.`,
    renderNotice(notice),
    ...routedLine,
    ...(ackUrl ? [`Acknowledge you are on it: ${ackUrl}`] : []),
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
    ...(ordered ? { contactChoice: ordered.choice } : {}),
  };
}
