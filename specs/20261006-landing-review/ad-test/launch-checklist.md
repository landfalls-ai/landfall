# Launch checklist (operator)

The operator's steps, in order. Claude never logs in to an ad platform; every step that needs an
ad account, a payment method or a public post is the operator's. Tick each box as it is done and
write the date next to it.

## 1. Decisions to record first (by 9 Oct)

- [ ] Total budget: $1,848 (Reddit $1,638 plus LinkedIn Israel $210), or another figure from the
      plan's options.
- [ ] Geography: Reddit in the United States, LinkedIn in Israel. No UK, EEA or Switzerland.
- [ ] No pixels and no Conversions API on any platform (decision D5).
- [ ] Ad accounts and the Reddit comment voice: company accounts under the landfalls.ai identity,
      with the founder replying from the advertiser profile and saying he is the founder.
- [ ] Organic posting identity after the flight: the Landfall LinkedIn Company Page and
      @landfallsai on X.
- [ ] The H6 guardrail: adopt $650 per qualified conversation, or write another figure into
      `preregistration.md` before launch.
- [ ] The Homebrew cask: keep the quarantine strip and disclose it (the reply sheet's answer), or
      another option.
- [ ] Account names in any footage: masked with role chips.

## 2. Ad accounts, with no tracking (7 to 9 Oct)

- [ ] Reddit Ads: a business advertiser account named Landfall, under the landfalls.ai identity,
      with billing. Do not install the Reddit Pixel. If Ads Manager demands a pixel id, create one
      and never install it.
- [ ] LinkedIn: the Landfall Company Page and a Campaign Manager account, with billing. Do not
      create an Insight Tag. Enhanced conversion tracking off. Audience Network off.
- [ ] In Reddit Ads Manager, find out and write the answers here:
  - [ ] Which text fields an image ad (promoted post) shows in the feed. If there is a body field,
        use the image ad; if not, use a free-form ad with the same 1200x1200 image. One format for
        every angle. Answer:
  - [ ] Whether a Traffic campaign launches with no pixel installed. If it cannot, stop and
        escalate before spending anything. Answer:
  - [ ] Which column counts clicks to the destination URL. Write its exact name into
        `preregistration.md` (Definitions, platform clicks). Answer:
  - [ ] Whether reach and frequency are reported per ad group. Answer:
  - [ ] The character limits for the headline and the body. The RD headlines run 120 to 149
        characters and the bodies 332 to 364. Answer:
  - [ ] Whether Reddit appends a click id to the destination URL, and whether it can be switched
        off. If it can, switch it off. Answer:
- [ ] In LinkedIn Campaign Manager's forecaster, the Israel audience is at least 300 people
      (LinkedIn recommends 50,000). If it is under that, broaden the titles. Answer:

## 3. Approvals and reads (10 to 12 Oct)

- [ ] Approve the ad copy (`README.md`, The ads) and the three images (`creatives/`).
- [ ] Approve the privacy notice rewrite (`apps/docs/src/pages/Privacy.tsx`, decision M6) before
      any paid click.
- [ ] Approve `reply-sheet.md`: fill every `OPERATOR:` blank or delete its sentence, then sign the
      approval box at its bottom.
- [ ] The manual Reddit read, 30 to 60 minutes: r/sre, r/devops, r/sysadmin and r/networking (tone,
      rules, recurring phrases), plus a look at the Reddit Ads Library for competitors.
- [ ] The observed signup test: 3 to 5 people each create an organization while you watch. Claude
      checks that each step's event arrives. Note where anyone got stuck.

## 4. The prerequisite gate (by 13 Oct)

Every item here is merged to dev and deployed (check `gh run list --workflow deploy-aws-dev.yml`),
or the launch moves (step 6).

- [ ] Analytics leak fixed in all three sites (decision M1): no campaign or referrer persistence, no
      click ids, no full URLs, no raw user agent.
- [ ] `utm_content` and `utm_term` allowlisted and validated (M2); section tracking that works on a
      phone (M3); the CTA ids (M4).
- [ ] Campaign codes carried through registration, stored with the account, and stamped on
      `signup.completed` and `org.created` (M5, migration `0073_signup_campaign`).
- [ ] The privacy notice rewrite is live (M6).
- [ ] The "Landfall: paid POC" dashboard definition exists (M7) and has been run once.
- [ ] The landing page claims fixed, Discord links gone, the walkthrough mailto carries the code
      (D1, D2, D3, D6, D7, D10, D12).
- [ ] No member limit on a new organization, and the new limit message (D4).
- [ ] `node specs/20261006-landing-review/ad-test/check-codes.mjs` passes.
- [ ] A grep of the live page finds none of: a price, "free tier", "trial", "Grandbo", "context
      lake", "every finding", "agents vote", "Discord", "ChatGPT". "No credit card." stays in the
      hero note on purpose. "Cursor" appears only in the CLI install list.

## 5. End-to-end checks (13 Oct, with Claude, PostHog access needed)

Use the test URL from `utm-codebook.md` for every check.

- [ ] Password registration in one tab. The test code arrives on `signup.completed` and
      `org.created`.
- [ ] Magic-link registration, finished from the emailed link in a new tab. The code still
      arrives.
- [ ] A visit the next day without codes. Expected to lose the code; write down that it was lost.
- [ ] A four-person room after the member-limit change: four people in one organization, with no
      402 and no limit message.
- [ ] Record whether the visit id and the account merged into one PostHog person.
- [ ] The payload probe: no click id, no `$session_entry_*`, no `$initial_*`, no `$current_url`,
      no full landing URL and no raw user agent leaves the page.
- [ ] Delete or mark the test organizations so no readout counts them.
- [ ] The dashboard goes live with the pre-registered rules in its description.

## 6. Build paused, submit for review (14 Oct)

Reddit, one campaign, Traffic objective, all devices, comments on, United States only, 19 Oct to
8 Nov, CTA "Learn More", no keyword, interest, lookalike or list expansion, no Opsgenie keyword:

- [ ] Ad group `poc1-rd-sre-a`: r/sre, r/devops, r/ExperiencedDevs, r/kubernetes, $18/day, ad RD-A.
- [ ] Ad group `poc1-rd-sre-b`: the same communities, $18/day, ad RD-B.
- [ ] Ad group `poc1-rd-sre-c`: the same communities, $18/day, ad RD-C.
- [ ] Ad group `poc1-rd-sys-a`: r/sysadmin, r/networking, $12/day, ad RD-A.
- [ ] Ad group `poc1-rd-sys-c`: r/sysadmin, r/networking, $12/day, ad RD-C.

LinkedIn, one campaign, Website visits, Israel only, lifetime budget $210, 19 Oct to 8 Nov,
single-image Sponsored Content at 1:1, CTA "Learn more":

- [ ] Titles: Site Reliability Engineer, DevOps Engineer, Platform Engineer, NOC Engineer, NOC Team
      Lead, NOC Manager, IT Operations Manager, Incident Manager, Engineering Manager, Director of
      Engineering, and Head of SRE, Infrastructure, Platform or DevOps. Company size 201+.
- [ ] No Member Groups, matched audiences or company lists. Audience Network off.
- [ ] Three creatives, LI-A, LI-B and LI-C, rotated evenly, each with its static URL.

Both:

- [ ] Every destination URL pasted exactly from `utm-codebook.md`, one per ad, no URL parameters
      field, no macros.
- [ ] Everything built **paused** and submitted for review. LinkedIn usually reviews within a day;
      keep a 72-hour buffer for the new Reddit account.
- [ ] Slip rule: if any box in step 4 is still open after 15 Oct, launch moves to 26 Oct and every
      later date moves a week. Write the new dates into `README.md`.

## 7. Flight (19 Oct to 8 Nov)

- [ ] Day 1 (19 Oct): unpause all five Reddit ad groups and the LinkedIn campaign.
- [ ] Comment duty, every day: twice a day from the Landfall advertiser profile, within hours, using
      the approved reply sheet, logging each reply and its time.
- [ ] Hold the X post queue for the whole flight (`apps/marketing/social/x-post-queue.md`).
- [ ] Days 1 to 7: no edits. Pause an ad group only for policy or brand harm, and log it.
- [ ] Day 5 (23 Oct): delivery and tracking check with Claude. Every ad group spending,
      `landing.viewed` per platform click plausible for each code, nothing leaking. No edits.
- [ ] Day 10 (28 Oct): export the comment text with ad and angle labels removed, for Claude's blind
      scoring. No budget moves.
- [ ] Day 14 (1 Nov): interim look only. No changes.
- [ ] Day 21 (8 Nov): the flight ends. Export the final CSVs from both ad managers, with reach and
      frequency per ad group and the daily rows (the election week is read separately), plus the
      second comment export.

Never, on any day: reallocate budget between ad groups, install a pixel, add an Opsgenie keyword,
or mention a price.

## 8. After the flight

- [ ] 9 to 20 Nov: the three org1 posts, on X and the LinkedIn Company Page, on the dates in
      `utm-codebook.md`, each with its angle's image. No boosting.
- [ ] 10 Nov: the preliminary readout (H1, H2, H3 final; H4, H5, H6 interim).
- [ ] Log every qualified conversation against the H6 rubric, with its code, through 15 Nov.
- [ ] 16 Nov: the final readout. Apply the decision rules in `preregistration.md`.
- [ ] Refresh `baseline.md`'s GitHub numbers for the side signals.
