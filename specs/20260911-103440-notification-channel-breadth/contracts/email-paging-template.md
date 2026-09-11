# Contract: paging/notification email template

**Rewritten 2026-09-11 per the real senior design review (research.md's "Design Review — REAL"
section, finding M1)**. The original version of this contract defined `incidentPageEmail()` as
taking structured raw fields (`responderName`, `role`, `severity`, `entity`, `impact`,
`dashboardUrl`, `onboardingSnippet`, `ackUrl`) — but the shared `OutboundEnvelope` port every
comms adapter's `send()` receives (`libs/comms/src/adapter.ts`) carries exactly `channel`, `body`,
`actions?`. `CommsService.send()` never derives more than that from the incident timeline for any
channel, so a template contracted to receive those fields could never actually be handed them.
This version is **body-driven**: the template takes the single already-composed plain-text page
body — the same string `libs/oncall/src/paging.ts`'s `buildPagingNotification()` already builds
for Slack — and nothing else.

New file: `libs/email-templates/src/templates/incident-page.ts` (naming mirrors `incident-invite.ts`/
`incident-resolved.ts`'s convention). Exported from `libs/email-templates/src/index.ts`.

## Signature

```ts
export interface IncidentPageInput {
  /**
   * The exact plain-text page body EmailCommsAdapter received in the
   * OutboundEnvelope: paging.ts's buildPagingNotification() output for Slack,
   * with any OutboundAction affordances already flattened onto it via
   * renderActionsAsText() — the identical treatment Teams/Telegram already
   * give actions (`${msg.body}${renderActionsAsText(msg.actions)}`).
   *
   * This is the ONLY content field. There is no responderName/role/severity/
   * entity/impact/dashboardUrl/onboardingSnippet/ackUrl input, because
   * OutboundEnvelope has no structured fields to carry them separately
   * (research.md M1) — CommsService.send() never derives more than
   * channel/body/actions from the timeline for ANY channel, so a template
   * that wanted them could never actually receive them without a second,
   * competing data flow into the feature-009 approval gate. Taking the same
   * body every other channel receives is also what keeps the approved and
   * the sent artifact identical (the gate-integrity concern the review
   * raised against the alternative, structured-port design).
   *
   * Already safe to interpolate into an HTML text node as-is: its only
   * untrusted segment (the incident notice: severity/entity/impact) was
   * escaped exactly once, upstream, by paging.ts's escapeUntrusted(), which
   * encodes `&`, `<`, `>` — the only three characters that matter for safety
   * in an HTML text node (a quote character is inert there; it only matters
   * inside an HTML attribute, and this template never builds one from body
   * content). This template does NOT call escapeHtml() on it a second time —
   * doing so would double-encode the already-escaped notice
   * (`&amp;` -> `&amp;amp;`), which research.md S2 identifies as the actual
   * hazard the earlier field-driven design invited.
   */
  body: string;
}

export function incidentPageEmail(input: IncidentPageInput): RenderedEmail;
```

## Rendering rules

- **Subject**: a fixed, non-identifying literal — e.g. `"You're on-call — a Landfall incident
  needs you"`. There is no per-incident entity/severity field available to interpolate into it
  (that data lives only inside `body`, as unstructured text) — a subject built by parsing `body`
  would be exactly the kind of body-structure coupling the body-driven design exists to avoid.
  Still never a UUID (the identity guardrail every other template in this lib follows), which a
  fixed literal trivially satisfies.
- **Text part**: the plain-text body IS `input.body`, framed with the same brand masthead/footer
  copy `renderText()` already gives every other template — `renderText()`'s `url`/`urlLabel`
  parameters become optional (both together; omitted here, since there is no single discrete URL
  to highlight separately from the body text — the dashboard/ack links are already inline in
  `body`, exactly as they are in the Slack message).
- **HTML part**: built via `layout.ts`/`renderEmail()` with static, compile-time-fixed section
  labels (`eyebrow`/`heading`, which escape their own literal arguments internally as normal — no
  double-escaping risk for static strings). The body itself is interpolated via `paragraph()` —
  the one component helper in `libs/email-templates/src/components.ts` documented as accepting
  "pre-escaped inline HTML," which `body` already is. `paragraph()` gains one new optional style
  parameter, `whiteSpace` (default unchanged, `'normal'`), and this template passes
  `{ whiteSpace: 'pre-wrap' }` so the body's existing newlines render as visual line breaks with
  **zero further transformation of the string** — no `\n` → `<br>` replacement, which would be a
  second, unnecessary operation on content that must not be touched again after `escapeUntrusted()`
  escaped it (research.md R7's newline-handling note).
- **Links inside `body` are not auto-linked.** The dashboard/ack URLs already present in `body`
  as plain text are left as plain text in the HTML part too, rather than pattern-matched and
  wrapped in `<a href>` tags. This is a deliberate simplicity/security tradeoff, not an oversight:
  auto-linking would mean parsing `href` attribute values out of body content, reopening exactly
  the kind of "build a security-sensitive attribute from body text" surface the body-driven
  redesign avoids elsewhere. Most mail clients auto-linkify bare `http(s)://` URLs in plain text
  regardless, so this costs little in practice.
- **No incident UUID, ever** — the same identity guardrail `incident-invite.ts`'s own doc comment
  states (Principle II / feature 024): the fixed subject names no incident-specific identifier at
  all, structured or otherwise.

## Test coverage contract (`libs/email-templates/test/templates.spec.ts`, extended)

- Renders all three `RenderedEmail` parts non-empty for a minimal valid `body`.
- **No-double-escaping regression test** (research.md S2): given a `body` shaped the way
  `escapeUntrusted()` would actually produce it (containing `&amp;`, `&lt;`, `&gt;` from an
  originally-hostile severity/entity/impact value), the rendered `html` output must NOT contain
  `&amp;amp;`, `&amp;lt;`, or `&amp;gt;` anywhere — proof the template does not re-escape an
  already-escaped string.
- **Newline handling**: a multi-line `body` (e.g. containing the onboarding snippet's own embedded
  newlines) renders with `white-space: pre-wrap` on its containing element in the HTML part, and
  the text part preserves the body's line breaks exactly (byte-identical modulo the masthead/
  footer framing).
- A `body` containing literal `<script>`-shaped text (as `escapeUntrusted()` would have already
  turned it into `&lt;script&gt;`) never appears as an unescaped, executable-looking `<script>` tag
  in the rendered `html`.
- Omitting the `url`/`urlLabel` pair from `renderText()`'s now-optional parameters produces a text
  part with no dangling `undefined:`/`undefined` fragments, and every OTHER existing caller of
  `renderText()` (every pre-existing template) is unaffected — same output as before this change.
