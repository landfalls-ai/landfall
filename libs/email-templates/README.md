# `@landfall/email-templates`

Every email Landfall sends, in the landing page's own design system.

Before this library, the three outbound emails were four `<p>` tags each — the
first Landfall surface a new person ever sees (an invitation arrives before an
account does) looked nothing like the product they were being invited to. These
templates are the brand system from `apps/marketing/src/ds`, rebuilt for
email: the nav bar with the pixel mark, a near-black hero, a paper card holding
the action, the "two landfalls" story, and the near-black footer. Since PR #2391
that system is the app's own monochrome palette, and it is flat: a 1 px hairline
border or none, 12 px corners, no shadows. The colours in `src/tokens.ts` are the
hex values `apps/marketing/src/ds/tokens.css` ends at (email has no CSS
variables), the hairline is the app's `--hair` painted over white, and the radii
are marketing's `--lf-radius`. `test/tokens.spec.ts` follows every `var(--x)` to
its hex and checks the text contrast of each pair the layout uses.

## The emails

**Credential-bearing.** The link *is* the credential, so each states its own
lifetime and is single use.

| Template | Sent from | Trigger |
| --- | --- | --- |
| `organizationInvitationEmail` | `InvitationsService` | An owner/admin invites a teammate (7-day link) |
| `incidentInviteEmail` | `IncidentShareController` | A member invites someone into a live incident (15-minute link) |
| `passwordResetEmail` | `PasswordResetService` | Self-serve password reset (15-minute link) |

**Lifecycle.** Each links to an ordinary page behind the reader's own session,
so none of them states a link lifetime — a printed expiry beside a link that has
none is false, and it teaches readers to ignore the one place the clock really
is running. `test/templates.spec.ts` asserts that split in both directions.

| Template | Trigger | Why it exists |
| --- | --- | --- |
| `incidentResolvedEmail` | Incident status → resolved | The highest-open-rate email in the product: it arrives when the room's value is felt, and it is what makes the postmortem discoverable at all |
| `welcomeEmail` | Organization created | Three steps that turn an empty workspace into a working one, in the order they unblock each other. Not a feature tour |
| `invitationAcceptedEmail` | Invitation redeemed | Closes a loop that otherwise goes quiet — the inviter never learns whether it worked |
| `integrationStaleEmail` | Health check connected → failed | Credentials expire silently; without this the first anyone learns of it is mid-incident, when the agent cannot read the one dashboard that mattered |

> **Not yet wired.** The four lifecycle templates render and are tested, but
> nothing in `core-api` sends them yet — they need a reactor on the events they
> name above. The three credential-bearing emails are wired and live.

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
  `<style>` block is progressive only (mobile
  stacking) — the layout is correct without it.
- **The pixel mark and Beacon are HTML tables**, not images. Gmail and Outlook
  strip SVG, and every major client blocks remote images until the reader opts
  in, which would leave the brand absent at exactly the moment it has to be
  there. `sprites.ts` is generated from the landing page's own SVGs by
  `tools/sprites-to-email-pixels.ts`, so the two cannot drift.
- **Flat, so nothing depends on a shadow.** Edges are a 1 px hairline in a
  six-digit hex (Outlook drops `rgba()` on a border), and corners are 12 px. A
  rounded cell needs `border-collapse:separate` on its table, and the canvas adds
  `overflow:hidden` to round the dark bands inside it. Outlook's Word renderer
  ignores the radius and draws square corners, which is a fine fallback because
  no meaning rides on the shape. The old 2 px ink borders and hard shadow cells
  are gone, and `test/templates.spec.ts` fails if one comes back.
- **The type is the app's fallback stack** (the reader's system UI face, sentence case,
  weight 600 for headings and buttons; mono only for ids, times and transcripts). The app's
  licensed faces are not loaded, and nothing depends on a webfont arriving.
- **The literal URL always appears as selectable text** under the button. Each
  of these emails carries a single-use credential; a reader whose client mangles
  the button still has to be able to finish the job.

## Adding one

Add a template under `src/templates/`, export it from `src/index.ts`, add a
sample to `tools/preview.ts`, and add it to the `ALL` table in
`test/templates.spec.ts` — the shared specs (escaping, plain-text part, link
present in both parts, size under Gmail's clipping threshold, brand shell)
then run against it automatically.
