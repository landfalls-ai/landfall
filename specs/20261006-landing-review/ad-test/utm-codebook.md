# UTM codebook

Every campaign code the test uses, what it means, and the exact URL to paste. Published before
launch together with the pre-registered rules (`preregistration.md`). Run `node check-codes.mjs`
from this folder after any edit: it checks every URL below against the validation rule and fails
on a code that is not in this book.

## The scheme

| Key | Paid | Organic (after the flight) | Test |
| --- | --- | --- | --- |
| `utm_source` | `reddit` or `linkedin` | `x` or `linkedin` | `test` |
| `utm_medium` | `paid_social` | `organic_social` | `test` |
| `utm_campaign` | `poc1-{rd\|li}-{segment}-{angle}` | `org1-{x\|li}-{angle}` | `poc1-test` |
| `utm_content` | `{angle}-img1` | `{angle}-img1` | `test` |
| `utm_term` | not used | not used | not used |

- `poc1` means paid and `org1` means organic. Platform, audience and angle are all inside
  `utm_campaign`, so the read never depends on `utm_content`; `utm_content` names the image.
- Reddit segments: `sre` (r/sre, r/devops, r/ExperiencedDevs, r/kubernetes) and `sys` (r/sysadmin,
  r/networking). The LinkedIn segment is `il` (Israel).
- Angles: `a` channels scatter, `b` teammates' agents work in private, `c` a pasted hypothesis
  reads as fact.
- Campaign 2, the six organic weeks from 9 November to 18 December 2026
  (`apps/marketing/social/x-campaign.md` and `linkedin-campaign.md`): `utm_campaign=org2-{x|li}-{post}`,
  `utm_medium=organic_social`, and `utm_content` names the asset (`text`, `thread`, `profile`,
  `doc-agents`, `doc-limits`, `image-a`, `video-v01`, `video-v02`, `video-v03`, `video-v08`). Never
  counted as paid, and never counted in the org1 read.

### Who counts as paid

A visit, a signup or an organization counts as paid only when `utm_medium` is `paid_social` **and**
`utm_campaign` is one of the eight paid codes below, matched exactly. Never match on the `poc1`
prefix: `poc1-test` starts with it and must never be counted. Never count `org1` traffic, or an
organization with no code, as paid.

## The validation rule

**On the sites** (the analytics change, decision M2, shipping in its own PR): a `utm_*` value is kept
only if it is 1 to 64 characters, each a lowercase letter, a digit, a dash, an underscore or a dot
(`^[a-z0-9._-]{1,64}$`). Anything else is dropped: the key is not sent at all. Only the five
`utm_*` keys are read; every other query parameter, including any ad click id, is ignored, and an
account stores nothing but those five keys. The same rule applies to the codes the landing page's
buttons carry to app.landfalls.ai and to what registration stores with the new account.

**For whoever writes a code** (stricter, so a code passes on every surface): start with a letter
or a digit, then lowercase letters, digits, dashes or underscores, 40 characters at most
(`^[a-z0-9][a-z0-9_-]{0,39}$`). Every value is typed by hand, once per ad. No platform macros
(`{{...}}`, `{campaign_id}` and the like), no click or impression ids, nothing shaped like a UUID,
no capitals and no dots.

Until the analytics change ships, origin/dev reads only `utm_source`, `utm_medium` and
`utm_campaign` and does not validate them (`apps/marketing/src/analytics/client.ts:76`). That is
why the angle lives in `utm_campaign`: the test reads correctly either way.

## Paid codes (8)

| Code | Platform | Audience | Angle | Ad | Image | Budget |
| --- | --- | --- | --- | --- | --- | --- |
| `poc1-rd-sre-a` | Reddit | SRE/platform, United States | A | RD-A | `a-img1` | $18/day |
| `poc1-rd-sre-b` | Reddit | SRE/platform, United States | B | RD-B | `b-img1` | $18/day |
| `poc1-rd-sre-c` | Reddit | SRE/platform, United States | C | RD-C | `c-img1` | $18/day |
| `poc1-rd-sys-a` | Reddit | Sysadmin/network, United States | A | RD-A | `a-img1` | $12/day |
| `poc1-rd-sys-c` | Reddit | Sysadmin/network, United States | C | RD-C | `c-img1` | $12/day |
| `poc1-li-il-a` | LinkedIn | Israel, titles in `README.md` | A | LI-A | `a-img1` | shared $210 lifetime |
| `poc1-li-il-b` | LinkedIn | Israel | B | LI-B | `b-img1` | shared $210 lifetime |
| `poc1-li-il-c` | LinkedIn | Israel | C | LI-C | `c-img1` | shared $210 lifetime |

Exact destination URLs, one per ad, pasted as static URLs (no URL parameters field, no macros):

```
https://landfalls.ai/?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-a&utm_content=a-img1
https://landfalls.ai/?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-b&utm_content=b-img1
https://landfalls.ai/?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-c&utm_content=c-img1
https://landfalls.ai/?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sys-a&utm_content=a-img1
https://landfalls.ai/?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sys-c&utm_content=c-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=poc1-li-il-a&utm_content=a-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=poc1-li-il-b&utm_content=b-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=poc1-li-il-c&utm_content=c-img1
```

## Organic codes (6), 9 to 20 November only

One post per angle on X (@landfallsai) and on the Landfall LinkedIn Company Page, the same day,
with the angle's paid image. The post text is in `apps/marketing/social/x-post-queue.md`.

| Code | Where | Angle | Image | Date |
| --- | --- | --- | --- | --- |
| `org1-x-a` | X | A | `a-img1` | Tue 10 Nov |
| `org1-li-a` | LinkedIn Company Page | A | `a-img1` | Tue 10 Nov |
| `org1-x-b` | X | B | `b-img1` | Thu 12 Nov |
| `org1-li-b` | LinkedIn Company Page | B | `b-img1` | Thu 12 Nov |
| `org1-x-c` | X | C | `c-img1` | Tue 17 Nov |
| `org1-li-c` | LinkedIn Company Page | C | `c-img1` | Tue 17 Nov |

```
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-a&utm_content=a-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-a&utm_content=a-img1
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-b&utm_content=b-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-b&utm_content=b-img1
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org1-x-c&utm_content=c-img1
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org1-li-c&utm_content=c-img1
```

Other posts in the X queue link to docs.landfalls.ai with no code. They are counted by referring
host only, never in any paid or org1 metric.

## Organic codes, campaign 2 (20), 9 November to 18 December 2026

The six-week X and LinkedIn campaigns in `apps/marketing/social/`. Each code is one post or one
profile field; the post text, the date and the asset are in the campaign file. A docs.landfalls.ai
link carries no code and is counted by the platform's own click count only.

| Code | Where | Post | Asset |
| --- | --- | --- | --- |
| `org2-x-profile` | X, the profile's link field | section 3 | `profile` |
| `org2-x-t1` | X | T1, last post of the thread | `thread` |
| `org2-x-v01` | X | V01 | `video-v01` |
| `org2-x-v02` | X | V02 (reserve) | `video-v02` |
| `org2-x-v03` | X | V03 | `video-v03` |
| `org2-x-v08` | X | V08 (reserve) | `video-v08` |
| `org2-li-l1` | LinkedIn, founder, first comment | L1 | `text` |
| `org2-li-l2` | LinkedIn, founder, first comment | L2 | `doc-agents` |
| `org2-li-l3` | LinkedIn, founder, first comment | L3 | `text` |
| `org2-li-l4` | LinkedIn, founder, first comment | L4 | `text` |
| `org2-li-l6` | LinkedIn, founder, in the body | L6 | `text` |
| `org2-li-l7v` | LinkedIn, founder, first comment | L7 with the video | `video-v01` |
| `org2-li-l7i` | LinkedIn, founder, first comment | L7 with the image | `image-a` |
| `org2-li-l8` | LinkedIn, founder, first comment | L8 | `text` |
| `org2-li-l10` | LinkedIn, founder, first comment | L10 | `text` |
| `org2-li-l11` | LinkedIn, founder, first comment | L11 | `text` |
| `org2-li-l12` | LinkedIn, founder, first comment | L12 | `text` |
| `org2-li-pd2` | LinkedIn Company Page, first comment | P1 | `doc-agents` |
| `org2-li-pv01` | LinkedIn Company Page, first comment | P3 | `video-v01` |
| `org2-li-pv03` | LinkedIn Company Page, first comment | P4 | `video-v03` |

```
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-profile&utm_content=profile
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-t1&utm_content=thread
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v01&utm_content=video-v01
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v02&utm_content=video-v02
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v03&utm_content=video-v03
https://landfalls.ai/?utm_source=x&utm_medium=organic_social&utm_campaign=org2-x-v08&utm_content=video-v08
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l1&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l2&utm_content=doc-agents
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l3&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l4&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l6&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l7v&utm_content=video-v01
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l7i&utm_content=image-a
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l8&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l10&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l11&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-l12&utm_content=text
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pd2&utm_content=doc-agents
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pv01&utm_content=video-v01
https://landfalls.ai/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=org2-li-pv03&utm_content=video-v03
```

## The test code, 13 October only

Used for the end-to-end checks in `launch-checklist.md` (password registration, magic-link
registration finished in a new tab, a visit the next day without codes, a four-person room). Its
medium is `test`, so no paid filter can pick it up.

```
https://landfalls.ai/?utm_source=test&utm_medium=test&utm_campaign=poc1-test&utm_content=test
```

Expected on the server side: `signup.completed` and `org.created` for the test accounts carry
`utm_source=test`, `utm_medium=test`, `utm_campaign=poc1-test`. Delete the test organizations
afterwards, or mark them so the readout excludes them.

## The walkthrough email

"Book a walkthrough" is a mailto to jhonny@landfalls.ai (decision D6). When the visit arrived with
a valid code, the subject carries it in parentheses; otherwise it is the plain subject.

| Visit | Subject |
| --- | --- |
| With `utm_campaign=poc1-rd-sre-a` | `Landfall walkthrough (poc1-rd-sre-a)` |
| With no valid code | `Landfall walkthrough` |

Count walkthrough emails by the code in the subject; log each one against the H6 rubric
(`preregistration.md`).

## What must never appear in a URL

- `li_fat_id`: LinkedIn adds it only with enhanced conversion tracking, which stays off, and no
  Insight Tag is created.
- Any other click id (`gclid`, `gbraid`, `wbraid`, `fbclid`, `rdt_cid`, `ttclid`, `twclid`,
  `msclkid`, `dclid`, `igshid`, `gclsrc`). If a platform appends one anyway, the sites strip it
  before anything is sent (decision M1), and the tracking gate in `preregistration.md` pauses the
  ads if one is ever seen in a payload.
- A URL fragment (`#...`). Every ad lands on the top of the page.
