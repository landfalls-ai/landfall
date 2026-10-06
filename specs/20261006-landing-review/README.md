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
