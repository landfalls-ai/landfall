# Third-party brand marks

Logos of the companies Landfall integrates with, shown in the Integrations
catalog (`features/integrations/ProviderLogo.tsx`). Same documentation
discipline as `../figures-catalogue/README.md`: every file records where it
came from and what we are allowed to do with it.

**These are other companies' trademarks.** Nothing in this directory may be
hand-drawn, redrawn, recolored, traced, or "approximated". A mark either comes
from the holder's own published asset under terms that cover this use, or it
does not go in — the provider falls back to its letter monogram instead, which
`ProviderLogo.tsx` treats as a real path, not an error state.

Retrieved 2026-08-19. Re-check terms before adding to this directory; brand
policies change, and three of the four blocked entries below changed within
the last few years.

---

## Vendored here

### `coralogix-icon.png` — Coralogix

- **Source:** `https://coralogix.com/wp-content/uploads/2025/09/cropped-cropped-favicon-192x192.png`
  — the icon Coralogix serves as its own site favicon (declared in
  `<link rel="icon">` on `https://coralogix.com/`).
- **File:** 192x192 PNG, 3.2 KB, used unmodified (scaled down by CSS only).
- **Terms** — Coralogix Brand Pack, `https://land.coralogix.com/brand/`, which
  grants third-party use without a negotiated licence and lists the
  restrictions verbatim as: *"Modify Logos - create any modified versions of
  the Coralogix logo. Logo Integration - don't combine our logo with your own
  logo. Confuse Coralogix - keep Coralogix independent, and don't confuse it
  with other brands. Colors, Dimensions, & Spacing - be sure to use the correct
  design (background, contrast, etc) when using the Coralogix logo."*
  We modify nothing, combine nothing, and render it on its own neutral slot.
- **Why the favicon and not the logo kit:** the official kit
  (`https://coralogix.com/wp-content/uploads/2025/07/Coralogix-Logo-pack.zip`,
  32 files, checked) ships **only** horizontal / vertical / mono lockups — every
  file includes the "Coralogix" wordmark. There is no icon-only file in it, and
  a 177x34 wordmark is illegible in a 38px circular slot. Isolating the icon
  from a lockup ourselves would be "creating a modified version", which the
  guidelines above prohibit outright. The favicon is Coralogix's *own*
  standalone use of the same mark — geometrically identical to the icon element
  of the official lockup (outer disc `#86FFC9`, inner disc `#13E989`, radius
  ratio 0.741 in both) — so it is the holder-published icon-only asset rather
  than a derivative of ours.
- **Upgrade path:** if Coralogix ever publishes an icon-only SVG, swap it in.

---

## Deliberately NOT vendored

Four providers stay on the letter-monogram fallback. In every case this is the
trademark holder's own written policy forbidding exactly this use — not an
asset we failed to find, and not something to work around by pulling the mark
from an unofficial mirror, an icon set that carries it without permission, or
a redraw. These are also precisely the brands `simple-icons` removed at the
holders' request, which is the same policy showing up in a second place.

### AWS (`aws`)

- **Policy:** AWS Trademark Guidelines & License Terms,
  `https://aws.amazon.com/trademark-guidelines`
- **Blocking language:** third parties describing an AWS integration are told
  *"Any such use should be in plain text only (no logos) and used to make true
  factual statements"*, with the recommended form being a name reference
  (`"YourApp for Amazon S3"`). Logo files themselves are not on the public
  guidelines page; they sit behind AWS Partner Central (login required), and
  the "Powered by AWS" licence is scoped to identifying *your own content
  running on AWS*, which an integrations catalog entry is not.
- **To unblock:** AWS Partner Network membership, then the Marketing Toolkit in
  Partner Central.

### Microsoft Azure (`azure`) and Microsoft Teams (`teams`)

- **Policy:** Microsoft Trademark and Brand Guidelines,
  `https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks`
- **Blocking language:** *"our logos, app and product icons, illustrations,
  photographs, videos, and designs can never be used without an express
  licence"* and *"Many uses, including our logos, app and product icons, and
  other designs, will require a licence first."* Microsoft explicitly permits
  the textual form instead (*"Contoso app is built on Microsoft Azure"*).
- **To unblock:** an express licence from Microsoft, or the partner-led
  marketing route if Landfall joins the Microsoft partner programme.

### Slack (`slack`)

- **Policy:** Slack Brand Terms of Service,
  `https://slack.com/terms-of-service/slack-brand` (+ media kit,
  `https://slack.com/media-kit`)
- **Blocking language:** *"Don't use a Slack asset as a substitute for your own
  — if you don't have a logo, please do not co-opt ours"* and *"Don't include
  screenshots in your product user interface"*; most brand-feature uses require
  *"a specific written licence"*. What Slack does grant is textual: *"You are
  entitled to say that your application is integrated with Slack or that you
  are a Slack Platform Partner if you have an app in the Slack Marketplace."*
  Slack's app guidelines separately say apps *"shouldn't use any logos or
  similar imagery to represent Slack other than the examples provided in the
  Slack Brandfolder"* — a gated brand portal.
- **To unblock:** Slack's own media kit names the route — email
  `feedback@slack.com` with a visual mockup of the intended use, for cases the
  standing guidelines do not cover. A Slack Marketplace listing would also
  change the position.

---

## A note on nominative fair use

Showing a vendor's logo to truthfully identify a real, working integration is
a use many products rely on, and there is a reasonable argument it is
permissible regardless of the guidelines above. That argument is a decision for
the product owner and their counsel to make explicitly — it is not one to make
silently by committing the file. Until it is made, the monogram stands.
