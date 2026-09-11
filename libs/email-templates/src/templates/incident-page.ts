/**
 * "You're on-call and have been paged" — the email counterpart of the Slack
 * paging message (epic #197, notification channel breadth).
 *
 * BODY-DRIVEN BY DESIGN (senior design review finding M1, 2026-09-11): this
 * template does NOT take responderName/role/severity/entity/impact/
 * dashboardUrl/onboardingSnippet/ackUrl as separate fields. The shared
 * `OutboundEnvelope` port every comms adapter's `send()` receives
 * (`libs/comms/src/adapter.ts`) carries exactly `channel`/`body`/`actions?` —
 * `CommsService.send()` never derives more than that from the incident
 * timeline for ANY channel, so a template designed to receive those fields
 * separately could never actually be given them. This template instead takes
 * the single already-composed plain-text page body `libs/oncall/src/paging.ts`'s
 * `buildPagingNotification()` already builds for Slack — the exact same string
 * every other comms channel (Slack, Teams, Telegram) already receives.
 *
 * This is also what keeps the feature-009 approval gate honest: a human
 * approves ONE body, and every channel — including this one — sends exactly
 * that body, never a re-rendering from re-derived fields that could diverge
 * from what was approved.
 *
 * ESCAPING (finding S2): `body`'s only untrusted segment (the incident
 * notice: severity/entity/impact) was already escaped exactly once, upstream,
 * by `paging.ts`'s `escapeUntrusted()`, which encodes `&`, `<`, `>` — the only
 * three characters that matter for safety in an HTML text node (a quote
 * character is inert there). This template does NOT call `escapeHtml()` on
 * `body` a second time — that would double-encode the already-escaped notice
 * (`&amp;` -> `&amp;amp;`). `body` is interpolated via `paragraph()`, which
 * this lib already documents as accepting "pre-escaped inline HTML" — exactly
 * the state `body` is already in.
 *
 * NEWLINE HANDLING (research.md R7): rather than transform the (already-
 * escaped) string by replacing `\n` with `<br>`, the wrapping `<p>` carries
 * `white-space: pre-wrap`, rendering the string's existing newlines as visual
 * line breaks with zero further transformation of `body` itself.
 *
 * No incident UUID, ever (Principle II / feature 024 identity guardrail) —
 * trivially true here, since the fixed subject names no incident-specific
 * identifier, structured or otherwise.
 */

import { eyebrow, heading, paragraph } from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { ICON_STORM } from '../sprites';
import { DEEP_SEA } from '../tokens';

export interface IncidentPageInput {
  /**
   * The exact plain-text page body EmailCommsAdapter received in the
   * OutboundEnvelope — paging.ts's buildPagingNotification() output for
   * Slack, with any OutboundAction affordances already flattened onto it via
   * renderActionsAsText() (the same treatment Teams/Telegram already give
   * actions). See this file's own doc comment above for why there is no
   * other field.
   */
  body: string;
}

const SUBJECT = "You're on-call — a Landfall incident needs you";

export function incidentPageEmail(input: IncidentPageInput): RenderedEmail {
  const body =
    eyebrow('Paging') +
    heading("You're on-call") +
    paragraph(input.body, { whiteSpace: 'pre-wrap', size: 14 });

  return {
    subject: SUBJECT,
    html: renderEmail({
      subject: SUBJECT,
      preheader: "You're on-call and have been paged for a Landfall incident.",
      navLabel: 'Paging',
      hero: {
        eyebrow: 'Active page',
        heading: 'A responder is needed.',
        lead: "You're on-call and have been paged. The full notice, dashboard link, and onboarding steps are below.",
        sprite: ICON_STORM,
        background: DEEP_SEA,
      },
      body,
      footerNote: "You received this because you're on-call for this organization's incidents.",
    }),
    text: renderText({
      heading: "You're on-call",
      lines: input.body.split('\n'),
      footerNote: "You received this because you're on-call for this organization's incidents.",
    }),
  };
}
