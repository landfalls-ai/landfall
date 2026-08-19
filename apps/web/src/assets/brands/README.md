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

## Round 2 (2026-08-19): the narrower small-icon question

The four entries above cite each holder's **general** trademark/brand page. The
product owner's follow-up instinct was that a company whose own marketplace
shows third-party listings must publish a *narrower* policy for a small icon —
distinct from the "full logo" restriction — the way Coralogix's favicon turned
out to be fair game even though its logo kit was not.

So each brand's app-directory / marketplace / partner-listing policy was read
directly, not just the general page. **Outcome: nothing new could be vendored.**
The narrower policies are real and were found, but none of them grants this use.
Per brand, one of three outcomes, kept explicitly separate below:

| Brand | Outcome |
| --- | --- |
| Slack | **Found but gated** — Slack Partner Program / Marketplace listing |
| Microsoft Azure | **Narrower policy found, still excludes this use** — Azure Architecture Icons |
| Microsoft Teams | **No narrower allowance found** — the Teams store icon spec is about *your own* icon |
| AWS | **Found but gated** — APN Partner Badges / Buy with AWS Trademarks License |

### The recurring trap in all four

Every one of these marketplaces publishes a detailed **icon specification** —
Slack wants 512x512, Teams wants a 192x192 colour icon plus a 32x32 outline
icon. It is easy to read those as "here is the sanctioned small icon". They are
not: they specify the icon **the third party supplies for its own app**. None of
them is permission to display the platform's mark. That distinction is the whole
answer to this round's question, and it is the same in all four cases.

### Slack — found but gated (do NOT sign up on the owner's behalf)

Checked, beyond the general brand ToS already cited:

- Slack Marketplace app guidelines and requirements —
  `https://docs.slack.dev/slack-marketplace/slack-marketplace-app-guidelines-and-requirements/`
  Its icon requirement is for the submitting app's own 512x512 icon. On Slack's
  own marks it only says that by distributing through the Marketplace *"you
  agree to abide by the following core policies and terms: Brand Guidelines"* —
  i.e. it defers to the page already cited, adding nothing narrower.
- App Directory distribution guidelines — `https://api.slack.com/directory/guidelines`
  (now redirecting into the same Marketplace guidelines).
- Media kit — `https://slack.com/media-kit`. Re-read specifically for a
  favicon/glyph-scale carve-out: **there is none.** Assets are a "Logos"
  collection and product screenshots, and the escape hatch is still
  `feedback@slack.com` with a visual mockup.
- Slack Brand Center — `https://brand.slackhq.com/` — **login-gated** (verified:
  the page renders a sign-in prompt and points employees at an internal Slack
  channel).
- The media kit's own asset library —
  `https://salesforce.widencollective.com/c/yn6bxnam` — also **login-gated**
  (verified: the collection presents a Login link, no anonymous download).

The genuine narrower allowance is the **Slack Partner Program**
(`https://slack.com/partners`, terms at
`https://slack.com/terms-of-service/partners`, and the Slack Marketplace
Agreement at `https://slack.com/terms-of-service/slack-marketplace`). A partner
whose app is listed on the Slack Marketplace gets *"access to the partner
community, roadmap visibility, a partner badge, and partner webinars"*, and the
Brand ToS already quoted grants the matching entitlement: *"You are entitled to
say that your application is integrated with Slack or that you are a Slack
Platform Partner if you have an app in the Slack Marketplace."* The same terms
add that once an app is removed from the Marketplace the developer may no longer
use any Slack mark or call itself a Slack Partner.

**What that would cost:** building an actual Slack app, submitting it for
Marketplace review, and accepting the Slack Marketplace Agreement — a real
business relationship and a signed agreement, not a download. Not started, and
no account was created. Landfall does have a Slack integration, so this is a
plausible route later; it is a product decision, not a brand-asset errand.

### Microsoft Azure — narrower policy found, and it still excludes this use

This is the one case where a narrower, genuinely self-serve download exists:
**Azure Architecture Icons**, `https://learn.microsoft.com/en-us/azure/architecture/icons/`
— an official per-service icon set, direct zip
(`https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V24.zip`),
no login, no partner status, no form.

It still does not cover an integrations catalog, and the page says so in two
places. The terms enumerate the permitted uses exhaustively: *"Microsoft permits
the use of these icons in architectural diagrams, training materials, or
documentation. You can copy, distribute, and display the icons only for the
permitted use unless granted explicit permission by Microsoft. Microsoft
reserves all other rights."* And the Don'ts include, verbatim: *"Don't use
Microsoft product icons to represent your product or service."* A card in the
product's own Integrations screen is not a diagram, training material or
documentation, and "only for the permitted use" is not a list this can be added
to unilaterally.

Worth recording precisely because it is the closest any of the four gets: the
narrow policy exists, is free, is ungated, and is still the wrong licence for
this surface. (If the docs site ever draws an architecture diagram of the
integrations pipeline, that use **is** covered — a different surface, a
different answer.)

**The licensed route Microsoft names:** `trademarks@microsoft.com` for anything
outside the published guidelines, plus a Partner-led Marketing attestation form
at `https://aka.ms/partnerled-marketing-attestation` (redirects to a Microsoft
Forms attestation, `https://forms.office.com/r/tEyB18azFz`) for partners
marketing an integration with Microsoft technologies. Neither was pursued: both
are an application, and one is an attestation binding the company.

### Microsoft Teams — no narrower allowance found

- Teams Store validation guidelines —
  `https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines`
- Design your app icon for the Teams store —
  `https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/design/design-teams-app-icon-store-appbar`

Both are entirely about the icon **you** supply: a 192x192 colour icon with a
120x120 safe area, and a 32x32 white-on-transparent outline icon, which must
match the marketplace icon in the Partner Center listing. There is no Teams-mark
grant anywhere in them, and no favicon/small-icon carve-out on the trademark
side either — the general usage page states flatly *"Don't use Microsoft's
logos, icons, or designs, in any manner."*

The nearest badge-shaped thing is the **"Get it from Microsoft AppSource"**
badge (`https://learn.microsoft.com/en-us/partner-center/marketplace-offers/promote-your-office-store-solution`),
which requires a published AppSource/Marketplace listing and is an *AppSource*
badge, not a Teams mark — it says where to buy your product, not which product
you integrate with. Wrong shape for this slot even if we had it. The archived
Microsoft 365 architecture icon set
(`https://learn.microsoft.com/en-us/microsoft-365/solutions/architecture-icons-templates`,
now marked retired) carries Teams artwork under the identical *"architectural
diagrams, training materials, or documentation"* terms as Azure's, so it fails
for the same reason.

### AWS — found but gated (do NOT sign up on the owner's behalf)

Three narrower mechanisms exist. None fits, and the two that come closest are
gated:

1. **AWS Architecture Icons** — `https://aws.amazon.com/architecture/icons/`.
   Self-serve download, but AWS scopes it to *"create architecture diagrams"*
   and materials like whitepapers, presentations, data sheets and posters. The
   Trademark Guidelines' fair-use section still governs an integration claim,
   and still reads *"Any such use should be in plain text only (no logos)"*.
   Same shape of answer as Azure's icon set: a real narrow policy, wrong surface.
2. **"Powered by AWS" logo** — `https://aws.amazon.com/co-marketing/`. This one
   is genuinely ungated (direct files at
   `https://d0.awsstatic.com/logos/powered-by-aws.png` and
   `…/powered-by-aws-white.png`, no account). But Trademark Guidelines §3(a)
   scopes it to identifying *your own* content or software as running on the
   Services. Putting it on an AWS integration card would be asserting something
   different from what the licence grants, so it is not a shortcut — it is a
   misuse that happens to be easy. Deliberately not taken.
3. **AWS Partner Badges** — Guidelines §3(b) permits them only *"if you are
   eligible as described on the APN Site"*; badge files are generated by Badge
   Manager inside AWS Partner Central, behind APN membership. The most
   listing-specific licence AWS publishes is the **Buy with AWS Trademarks
   License** (`https://aws.amazon.com/legal/buy-with-aws-trademarks-license`),
   covering the BUY WITH AWS / TRY FREE WITH AWS / VIEW OFFERS ON AWS /
   AVAILABLE IN AWS MARKETPLACE marks. Its prerequisites, verbatim in substance:
   registered as an authorized AWS Marketplace seller or reseller, a signed AWS
   Customer Agreement, at least one public AWS Marketplace product listing or
   resale authorization, and agreement to the Service Terms for AWS Marketplace
   Sellers. That is the exact program and the exact requirements — a seller
   relationship and signed agreements. Not started; no account created.

Note what it is *not*: even fully granted, it licenses "Available in AWS
Marketplace"-style marks for our own listing, not an AWS mark identifying the
AWS integration in our catalog. So the APN route answers a different question
than the one this file is about.

### Net effect on the code

`ProviderLogo.tsx` is unchanged this round. `aws`, `azure`, `teams` and `slack`
keep the letter monogram, now for a better-evidenced reason: not merely "the
general trademark page says no", but "the narrower, listing-specific policy was
found and read, and it says no too, or costs a business relationship".

---

## A note on nominative fair use

Showing a vendor's logo to truthfully identify a real, working integration is
a use many products rely on, and there is a reasonable argument it is
permissible regardless of the guidelines above. That argument is a decision for
the product owner and their counsel to make explicitly — it is not one to make
silently by committing the file. Until it is made, the monogram stands.
