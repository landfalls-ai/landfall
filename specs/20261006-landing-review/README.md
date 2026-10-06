# Landing page review and pricing removal (2026-10-06)

The operator asked for a full review of the landing page (https://landfalls.ai/), for the
pricing section to come off because the pricing model is not decided, and for a small paid
social test plan to see traction.

## What this change does

- Removes the pricing section (`#pricing`), its desktop nav and mobile menu links, its
  "Book a walkthrough" button and the analytics ids that only it used (`pricing` in
  `LandingSection` and `SECTION_IDS`, `pricing_walkthrough` in `CtaId`).
- Removes the `offers` block (price 0) from the SoftwareApplication JSON-LD, and the served
  HTML comment that described which features are premium.
- Keeps the one positioning line the pricing section carried, reworded, under "Why now":
  "Landfall is not a pager. It runs alongside PagerDuty, incident.io or Opsgenie, so keep
  the one you have. A PagerDuty or Opsgenie alert can open the room." Both triggers exist
  (`apps/core-api/src/triggers/opsgenie-webhook.controller.ts`, `libs/triggers/src/pagerduty.ts`).
- Moves the sitemap `lastmod` to 2026-10-06.

"No credit card." in the hero stays: it is true and names no price.

## Not in this change, on purpose

The review found pricing-model language outside the landing page. Each is a product decision,
so each waits for the operator:

- A new organization gets a 3-seat starter cap that answers the third invite with
  "Seat limit reached, upgrade required" (402), and Settings shows a self-serve plan switch
  (`plans-seed.service.ts`, `invitations.service.ts`, `libs/org-ui/src/billing/Billing.tsx`).
- The docs describe SSO, SCIM and Vendor Status Watch as plan entitlements
  (`identity/Okta.tsx:31`, `integrations/VendorStatusWatch.tsx:39`). That gating is real in the
  app today, so the docs change goes with the app change.
- The docs index heading "The postmortem is free." (`DocsIndex.tsx:106`).
- The investor deck and strategy review in `pitch/` still carry list prices.

## Screenshots

`screenshots/before-*.png` is production before this change; `screenshots/after-*.png` is
this branch built and served locally. Nav, the area where pricing sat, the "Why now" block,
and the mobile menu.

## Check after deploy

    curl -s https://landfalls.ai/ | grep -c -E 'id="pricing"|"price"|per responder|self-hosted'

must print 0.

## Docs pass (same day)

The operator then asked for the documentation site: every page of a kind follows one
structure, every page has real pictures and no empty frames (especially Integrations), no
picture shows an existing key or account, and no em dashes.

- **Privacy** (PR #2339, merged): 46 pictures blurred and 4 orphans deleted after two blind
  inspection passes per picture, then two more passes over the blurred set.
- **Structure** (this branch): five templates (Integration, Triggering, Identity, Guide,
  Architecture and reference) applied across 67 routes. Four new Triggering pages: Datadog,
  Coralogix, PagerDuty, Opsgenie; their trigger steps moved out of the integration pages.
- **Pictures**: 31 new pictures captured in a throwaway local organization ("Acme", example
  values only, secret fields masked): every integration's connect panel, the AWS IAM role
  wizard, the four SSO forms, Vendor Status Watch, the architecture upload dialog, two widget
  cards, and two real "connected" results (an mcp-grafana capture replay and the Source SDK
  reference server). Every empty frame is filled or removed; 12 pictures no page used are
  deleted. Vendor-console pictures (Okta, Entra, Google Cloud, Slack, Teams, Telegram, Sentry,
  Cortex XDR, Opsgenie, Buzz Desktop) need those accounts and are owed.
- **Gates**: `apps/docs/scripts/prerender.mjs` now fails the build on an empty frame, a picture
  whose file is missing, or an em or en dash anywhere in a served page.
- **Product copy**: the strings that appear inside these pictures lost their em dashes (AWS role
  wizard, AWS policy notes, provider select placeholder, SSO note, Vendor Status Watch,
  architecture map).

`screenshots/docs-before-slack.jpg` is production before; `docs-after-*.jpg` are this branch.
