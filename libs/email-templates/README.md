# `@landfall/email-templates`

Every email Landfall sends, in the landing page's own design system.

Before this library, the three outbound emails were four `<p>` tags each — the
first Landfall surface a new person ever sees (an invitation arrives before an
account does) looked nothing like the product they were being invited to. These
templates are the "storm to shore" brand system from `apps/marketing/src/ds`,
rebuilt for email: the horizon nav bar with the pixel mark, a sea-dark hero, a
paper card holding the action, the "two landfalls" story, and the deep-sea
footer.

## The emails

| Template | Sent from | Trigger |
| --- | --- | --- |
| `organizationInvitationEmail` | `InvitationsService` | An owner/admin invites a teammate (7-day link) |
| `incidentInviteEmail` | `IncidentShareController` | A member invites someone into a live incident (15-minute link) |
| `passwordResetEmail` | `PasswordResetService` | Self-serve password reset (15-minute link) |

Each is a pure function `(input) => { subject, text, html }`. Nothing here reads
config, touches a transport, or does I/O, so an email can be rendered and
asserted in a unit test with no SMTP server in the loop. `MailerService.send()`
takes the whole `RenderedEmail`, so a caller cannot compose a message
ad hoc — which is what keeps the set in one design system and keeps the
plain-text alternative mandatory rather than optional.

## Preview

```bash
pnpm nx run email-templates:preview   # → dist/email-preview/index.html
```

Writes both parts of every template, including the "we know nothing about this
incident yet" variants. Email is the one surface with no staging environment, so
the review step is deliberately cheap.

## Why it looks the way it does

Email is not a browser. Outlook renders through Word; Gmail's classic clients
drop stylesheets. So:

- **Tables, not divs**, and every style inlined at the element. The one
  `<style>` block is progressive only (webfonts for Apple Mail, mobile
  stacking) — the layout is correct without it.
- **The pixel mark and Beacon are HTML tables**, not images. Gmail and Outlook
  strip SVG, and every major client blocks remote images until the reader opts
  in, which would leave the brand absent at exactly the moment it has to be
  there. `sprites.ts` is generated from the landing page's own SVGs by
  `tools/sprites-to-email-pixels.ts`, so the two cannot drift.
- **Hard shadows are real ink-filled cells**, revealed by asymmetric padding —
  `box-shadow` does not survive Outlook.
- **The brand fonts degrade to monospace**, which still reads as the brand.
  Nothing depends on a webfont arriving.
- **The literal URL always appears as selectable text** under the button. Each
  of these emails carries a single-use credential; a reader whose client mangles
  the button still has to be able to finish the job.

## Adding one

Add a template under `src/templates/`, export it from `src/index.ts`, add a
sample to `tools/preview.ts`, and add it to the `ALL` table in
`test/templates.spec.ts` — the shared specs (escaping, plain-text part, link
present in both parts, size under Gmail's clipping threshold, brand shell)
then run against it automatically.
