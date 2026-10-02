# Index

Every page of the Company second brain of Acme, one line each, grouped by folder. 27 pages, generated 2026-10-02 16:00 UTC.

## Start

- [[Start here]]: What this vault is, how to read it, and where to begin. Generated 2026-10-02.
- [[AGENTS]]: The schema: layout, properties, relation words, the maturity ladder, what is generated and what is yours.
- [[log|Log]]: What changed, newest first. 11 entries.
- [[health|Health]]: A rule-based report. 4 items to look at.

## lessons (5)

What the brain believes, one page per lesson. Retired lessons stay, marked.

- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]: A deploy that replaces every checkout-api pod at once starts them with empty caches, and the session cache takes the full read load until they warm up.
- [[lessons/Client retries protect checkout during a cache miss storm|Client retries protect checkout during a cache miss storm]]: Retries on the session cache client keep checkout available while the cache is cold.
- [[lessons/Deploys cause checkout latency|Deploys cause checkout latency]]: Retired. Every deploy of checkout-api is followed by a few minutes of slow checkout.
- [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]]: Client retries multiply the load on a cold session cache and stretch the recovery from seconds to minutes.
- [[lessons/The payments on-call owns Stripe escalations|The payments on-call owns Stripe escalations]]: Escalations to Stripe go through the payments on-call, who holds the support contract.

## resources (3)

The architecture the brain has pieced together, one page per resource.

- [[resources/checkout-api|Checkout API]]: Service, assumed from incidents. Prices baskets and takes payment.
- [[resources/session-cache|Session cache]]: Data store, assumed from incidents.
- [[resources/stripe|Stripe]]: External dependency, known. Card payments.

## incidents (2)

Incidents that have a learning review, each with its findings quoted.

- [[incidents/Acme 3 Checkout errors for EU customers|Acme 3: Checkout errors for EU customers]]: Reviewed 2026-08-20, 2 lessons, 1 recommendation.
- [[incidents/Acme 4 Slow checkout after the morning deploy|Acme 4: Slow checkout after the morning deploy]]: Reviewed 2026-09-27, 2 lessons, 1 recommendation.

## improvements (2)

Recommendations from learning reviews, tracked until someone does them.

- [[improvements/Alert on cache hit rate below 50% for one minute|Alert on cache hit rate below 50% for one minute]]: Detect, p2, done. Done when: A page fires within a minute of a hit rate collapse.
- [[improvements/Warm the local cache before a pod takes traffic|Warm the local cache before a pod takes traffic]]: Prevent, p1, open. Done when: A new pod reports ready only after its cache hit rate passes 80%.

## notes (1)

People's own notes. Landfall generates nothing here except the README.

- [[notes/README|Your own notes]]: The folder for people's own notes. Nothing else is generated here.

## views (3)

Table views over the pages (Obsidian Bases).

- [[views/Improvements.base|Improvements]]: Recommendations in a table: open ones by priority, then all of them.
- [[views/Lessons.base|Lessons]]: Lessons in a table, grouped by maturity, with the contested and the retired on their own tabs.
- [[views/Resources.base|Resources]]: Resources in a table, with the assumed ones on their own tab.

## maps (1)

The architecture as a canvas.

- [[maps/Architecture.canvas|Architecture]]: The architecture as a canvas: 3 resources, 1 dependency, 2 assumed.

## skills (5)

Instructions for an agent working with this vault.

- [[skills/brain-schema/SKILL|brain-schema]]: The layout and vocabulary of the vault.
- [[skills/brain-query/SKILL|brain-query]]: Answer a question from the brain.
- [[skills/brain-health/SKILL|brain-health]]: Check the brain's health.
- [[skills/brain-review/SKILL|brain-review]]: Run a periodic review of the brain.
- [[skills/brain-notes/SKILL|brain-notes]]: Add a person's own notes.

## Not listed above

- `.obsidian/types.json`: the type of each property, so Obsidian shows dates as dates and counts as numbers. It carries no workspace state, plugin or theme.
- 1 redirect page under `lessons/`: a one-line page at an earlier name of a renamed lesson, with `type: redirect`, that links to the lesson. It is not counted as a lesson.
