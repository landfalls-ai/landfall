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
policies change, and three of the four entries that were blocked for two
rounds changed within the last few years.

---

## Round 3 (2026-08-19): the product owner's fair-use determination

AWS, Azure, Teams and Slack sat on the monogram through rounds 1 and 2. The
product owner then made the call the closing note of this file had been holding
open, verbatim:

> "I'm not going to use those icons to represent my application, Landfall. I
> want to use those icons as internal integration [indicators] to the third
> party services. It's not implying those third party services use my
> application — it's the other way around. So I think it's allowed."

That is a real distinction, not a workaround, and re-reading the blocking
language against it shows why: nearly all of it governs using someone else's
mark **to stand for you**. AWS scopes "Powered by AWS" to identifying *your own
content* as running on AWS. Slack says don't use a Slack asset *"as a substitute
for your own"* logo. Microsoft says don't use its product icons *"to represent
your product or service."* None of those describes a row in a catalog whose
entire job is to name the third-party service being connected.

**The determination is the product owner's to make and they made it. Two things
follow, and both are binding on future changes here:**

1. **Scope.** It covers the integrations catalog's logo slot — a mark
   identifying the service that row is about. It does **not** extend to
   Landfall's own listings, landing pages, marketing, co-branded assets, or
   anything implying endorsement or partnership. Those are the uses the
   guidelines actually forbid, and they remain off the table.
2. **Sourcing discipline is unchanged.** "Allowed to show it" never became
   "allowed to make one". Every file below is the holder's own published asset,
   **byte-identical to its source** (`shasum -a 256` checked against the
   original before committing), renamed only. No redraw, no recolor, no crop, no
   re-export, and nothing from a third-party icon mirror — the mirrors that turn
   up first for these four brands (icon aggregators, SVG dumps) are exactly what
   this rule exists to keep out.

The per-brand policy research from rounds 1 and 2 is kept below unchanged. It is
still the accurate record of what each holder's guidelines say; what changed is
the reading of which use those guidelines are about.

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

### `aws-icon.svg` — Amazon Web Services

- **Source:** `AWS-Cloud-logo_32.svg`, from `Architecture-Group-Icons_07312026/`
  inside the official **AWS Architecture Icons** asset package —
  `https://aws.amazon.com/architecture/icons/` → "Icon package", direct link
  `https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip`
  (self-serve, no login, no account).
- **File:** 6,364-byte SVG, copied out of the package unmodified. The AWS logo
  (wordmark + smile) in white on the brand's own `#242F3E` square.
- **Why this file:** it is the *general AWS mark*, deliberately not a
  service-specific icon (`Arch_Amazon-EC2_32.svg` and friends are the wrong
  claim — the row is "AWS", not "EC2"), and not the `AWS-Cloud_32.svg` group
  frame, which is a diagram container rather than the logo. The package also
  ships an inverted `AWS-Cloud-logo_32_Dark.svg` (navy logo on white) for dark
  surfaces; the base file was chosen because its self-contained dark square
  reads on both of this app's themes without needing to swap files.
- **Explicitly NOT used:** the "Powered by AWS" logo. It is the easiest AWS
  asset to get (ungated, direct PNGs at `https://aws.amazon.com/co-marketing/`)
  and it is the wrong one: Trademark Guidelines §3(a) scopes it to identifying
  *your own* content or software as running on AWS. Putting it on an AWS
  integration row would assert something the licence does not grant — a
  different claim from the one the fair-use determination above covers, so it
  stays out regardless of framing.

### `azure-icon.svg` — Microsoft Azure

- **Source:** `Icons/other/10018-icon-service-Azure-A.svg`, from the official
  **Azure architecture icons** package —
  `https://learn.microsoft.com/en-us/azure/architecture/icons/`, direct zip
  `https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V24.zip`
  (self-serve, no login).
- **File:** 2,036-byte SVG, copied out of the package unmodified. The Azure "A"
  in its own blue gradients, transparent background.
- **Why this file:** the *general Azure product mark*, not one of the ~700
  service icons in the same package (`Virtual-Machine`, `Storage-Accounts`, …).
  The package ships Microsoft's terms with it as
  `Azure_Public_Service_Icons/Microsoft_Terms_of_Use.pdf`, whose text matches
  the web page exactly: *"Microsoft permits the use of these icons in
  architectural diagrams, training materials, or documentation… Microsoft
  reserves all other rights."* Round 2 read that as excluding this slot, on the
  reading that the catalog represents Landfall; under the determination above it
  is the third-party service being named. Recorded plainly so the next reader
  sees both the terms and the call, rather than only the conclusion.
- **Rendering note:** the file carries `<linearGradient>` defs with generated
  ids. It is loaded via `<img src>`, not inlined, so those ids stay in their own
  document and cannot collide with the page. Keep it that way.

### `slack-icon.svg` — Slack

- **Source:** `https://docs.slack.dev/img/logos/slack-logo.svg` — the Slack mark
  as published on Slack's **own developer documentation site** (the same asset
  directory `https://api.slack.com/` serves; both declare
  `/img/logos/favicon.ico` as their icon).
- **File:** 869-byte SVG, byte-identical to the URL above. The Slack
  hash/clover mark in the four brand colours, icon-only — no wordmark.
- **Why this source:** it is the icon-only, developer-platform-hosted mark that
  rounds 1 and 2 could not find. Slack's consumer brand routes are all gated or
  wordmark-only: the Brand Center (`https://brand.slackhq.com/`) and the media
  kit's asset library (`https://salesforce.widencollective.com/c/yn6bxnam`) both
  require login (verified, both render a sign-in), and `https://slack.com/`'s
  own favicon is only 32x32 (`https://a.slack-edge.com/e6a93c1/img/icons/favicon-32.png`,
  the sibling sizes 404). The docs-site SVG is Slack-hosted, resolution-free and
  icon-only, so it is strictly the better of the two available official files.

### `teams-icon.ico` — Microsoft Teams

- **Source:**
  `https://teams.public.onecdn.static.microsoft/evergreen-assets/icons/microsoft_teams_logo_refresh_v2025.ico`
  — the Microsoft Teams web app's own favicon, on Microsoft's own CDN, declared
  on `https://teams.microsoft.com/` as
  `<link rel="shortcut icon" id="teams-favicon" href="…">`. Same provenance
  pattern as the Coralogix entry: the holder's own standalone icon-only use of
  its mark.
- **File:** 63,174-byte `.ico`, byte-identical to the URL above. It contains
  eight embedded PNGs (256, 64, 48, 40, 32, 24, 20, 16 px).
- **Why an `.ico` and not a PNG or SVG:** because that is the only format
  Microsoft publishes it in at a reachable URL. `.png` and `.svg` siblings at
  the same CDN path 404 (checked). Extracting the embedded 256px PNG would give
  a nicer file, but it would be a file Microsoft never published — so the
  container is vendored as-is instead, which is what "unmodified" has to mean
  here. Browsers decode `.ico` in `<img>` fine, and Vite already treats it as an
  asset type; `apps/web/jest.config.ts` needed `ico` added to its asset-stub
  mapper, which is the only plumbing this cost.
- **Also checked and rejected as sources:** the Microsoft 365 architecture icons
  package (`https://go.microsoft.com/fwlink/?linkid=869455`) — downloaded and
  searched; it is a generic UI-symbol set (`Chat.svg`, `People.svg`, a "Teams
  Purple" *styling* folder) and contains no Teams product logo. The Azure
  package above contains no Teams icon either. Every SVG that search engines
  surface for "Microsoft Teams icon SVG" is a third-party mirror
  (icon aggregators, SVG dumps), which the sourcing rule at the top of this file
  excludes.

---

## Deliberately NOT vendored — superseded, kept as the research record

**Everything from here down predates the Round 3 determination above.** All four
brands in this section now HAVE marks; the section is kept because the policy
research in it is accurate and worth not re-doing, and because it records what
each holder's guidelines actually say. Read it as "what the guidelines say",
not as "what this repo does".

*(As written in Round 1:)* Four providers stay on the letter-monogram fallback.
In every case this is the trademark holder's own written policy forbidding
exactly this use — not an asset we failed to find, and not something to work
around by pulling the mark from an unofficial mirror, an icon set that carries
it without permission, or a redraw. These are also precisely the brands
`simple-icons` removed at the holders' request, which is the same policy showing
up in a second place.

The clause that outlived this section is the last one: **no mirrors, no icon
sets carrying the mark without permission, no redraws.** That still binds, and
all four Round 3 files satisfy it.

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

### Net effect on the code, as of Round 2

`ProviderLogo.tsx` was unchanged that round. `aws`, `azure`, `teams` and `slack`
kept the letter monogram, for a better-evidenced reason than before: not merely
"the general trademark page says no", but "the narrower, listing-specific policy
was found and read, and it says no too, or costs a business relationship".

**Superseded in Round 3** — see the top of this file. What that research got
right is that none of these holders offers a *licence* covering a third-party
product surface. What it did not settle, because it is not a research question,
is which use the licence language is aimed at. That was the product owner's call
and they made it.

---

## A note on nominative fair use — RESOLVED

Showing a vendor's logo to truthfully identify a real, working integration is
a use many products rely on, and there is a reasonable argument it is
permissible regardless of the guidelines above. That argument is a decision for
the product owner and their counsel to make explicitly — it is not one to make
silently by committing the file.

**It was made explicitly on 2026-08-19**, quoted at the top of this file, and
the four marks were vendored on that basis. This note stays because it records
*why* the marks are here: a deliberate, attributable determination about a
specific use, not a drift in what the guidelines were read to say. Anyone
widening that use — a marketing page, a partner listing, a co-branded asset —
is outside what was decided and needs a fresh decision, not this one.
