// vault.fixtures.ts: one small organization's incident memory as a vault, shaped
// like specs/20261002-second-brain-vault/contracts/vault.md section 3.
//
// The same organization as `learning.fixtures.ts` (a database pool size of
// zero crash-looping a checkout service, two incidents, the resources
// checkout-api and payments-db), so the Wiki view, the why panel and the
// learning review tell one story. Used by the component tests here and by the
// web app's Playwright spec, which answers the stubbed API with these. Types
// only are imported, so the Playwright runner can load this file without the
// app's module graph.
import type { VaultPage, VaultPageKind, VaultTree, VaultTreePage } from '../../../api';
import { CANARY, DEPENDS, INC_41, INC_47, OLD_CANARY, POOL } from '../learning.fixtures';

const page = (path: string, title: string, kind: VaultPageKind, summary: string, extra: Partial<VaultTreePage> = {}): VaultTreePage => ({
  path,
  title,
  kind,
  folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  summary,
  ...extra,
});

export const P_START = 'Start here.md';
export const P_INDEX = 'index.md';
export const P_LOG = 'log.md';
export const P_HEALTH = 'health.md';
export const P_AGENTS = 'AGENTS.md';
export const P_POOL = `lessons/${POOL.title}.md`;
export const P_CANARY = `lessons/${CANARY.title}.md`;
export const P_DEPENDS = `lessons/${DEPENDS.title}.md`;
export const P_OLD_CANARY = `lessons/${OLD_CANARY.title}.md`;
export const P_CHECKOUT = 'resources/checkout-api.md';
export const P_DB = 'resources/payments-db.md';
export const P_INC_41 = 'incidents/ACME-41 Checkout 5xx after a config change.md';
export const P_INC_47 = 'incidents/ACME-47 Checkout errors after a canary deploy.md';
export const P_IMP_POOL = 'improvements/Refuse to start checkout-api with a pool size of zero.md';
export const P_IMP_CANARY = 'improvements/Make the canary gate read per-region error rates.md';
export const P_NOTES = 'notes/README.md';
export const P_BASE = 'views/Lessons.base';
export const P_CANVAS = 'maps/Architecture.canvas';
export const P_TYPES = '.obsidian/types.json';
export const P_SKILL_QUERY = 'skills/brain-query/SKILL.md';

/** The link names without the extension, the way the vault writes them. */
const L = (path: string): string => path.replace(/\.md$/, '');

export const VAULT_PAGES: VaultTreePage[] = [
  page(P_START, 'Start here', 'start', 'What this vault is and where to begin.'),
  page(P_AGENTS, 'AGENTS', 'schema', 'The layout, the properties, the relation words and the rules.'),
  page(P_INDEX, 'index', 'index', 'Every page, one line each.'),
  page(P_LOG, 'log', 'log', 'What changed, newest first.'),
  page(P_HEALTH, 'health', 'health', 'What needs a look: contested lessons, old seedlings, open improvements.'),
  // A lesson row carries the id of its memory entry, and an incident row its incident's.
  page(P_POOL, POOL.title, 'lesson', POOL.summary, { maturity: 'established', lens: 'stability', status: 'active', entryId: POOL.id }),
  page(P_CANARY, CANARY.title, 'lesson', CANARY.summary, { maturity: 'growing', lens: 'response', status: 'active', entryId: CANARY.id }),
  page(P_DEPENDS, DEPENDS.title, 'lesson', DEPENDS.summary, { maturity: 'seedling', lens: 'architecture', status: 'active', entryId: DEPENDS.id }),
  page(P_OLD_CANARY, OLD_CANARY.title, 'lesson', OLD_CANARY.summary, { maturity: 'retired', lens: 'response', status: 'retired', entryId: OLD_CANARY.id }),
  page(P_CHECKOUT, 'checkout-api', 'resource', 'The service that takes orders and writes them to payments-db.'),
  page(P_DB, 'payments-db', 'resource', 'The Postgres cluster behind payments and order writes.'),
  page(P_INC_41, 'ACME-41 Checkout 5xx after a config change', 'incident', 'A config change set the pool size to zero and checkout-api crash-looped.', { status: 'resolved', incidentId: INC_41.incidentId }),
  page(P_INC_47, 'ACME-47 Checkout errors after a canary deploy', 'incident', 'A canary build shipped without a pool size and passed the gate.', { status: 'resolved', incidentId: INC_47.incidentId }),
  page(P_IMP_POOL, 'Refuse to start checkout-api with a pool size of zero', 'improvement', 'A deploy with the pool size unset or zero fails validation before any pod starts.', { status: 'open' }),
  page(P_IMP_CANARY, 'Make the canary gate read per-region error rates', 'improvement', 'A canary that breaks one region is stopped within five minutes.', { status: 'open' }),
  page(P_NOTES, 'README', 'note', 'The folder for your own notes.'),
  page(P_BASE, 'Lessons', 'view', 'Lessons by maturity, as a table in Obsidian.'),
  page('views/Resources.base', 'Resources', 'view', 'Resources and what depends on them, as a table in Obsidian.'),
  page('views/Improvements.base', 'Improvements', 'view', 'Open improvements, as a table in Obsidian.'),
  page(P_CANVAS, 'Architecture', 'canvas', 'The architecture as a canvas in Obsidian.'),
  page('skills/brain-schema/SKILL.md', 'brain-schema', 'skill', 'The layout, the properties and the relation words.'),
  page(P_SKILL_QUERY, 'brain-query', 'skill', 'Answer from incident memory: start at the index, follow links, cite the page.'),
  page('skills/brain-health/SKILL.md', 'brain-health', 'skill', 'Read the health report and explain each item.'),
  page('skills/brain-review/SKILL.md', 'brain-review', 'skill', 'A periodic review of what was learned.'),
  page('skills/brain-notes/SKILL.md', 'brain-notes', 'skill', 'Add your own notes without touching generated folders.'),
  page(P_TYPES, 'types', 'config', 'Property types for Obsidian.'),
];

const link = (from: string, to: string): { from: string; to: string } => ({ from, to });

export const VAULT_LINKS: Array<{ from: string; to: string }> = [
  // The change log, newest first: its order is "most recently changed".
  link(P_LOG, P_POOL),
  link(P_LOG, P_INC_47),
  link(P_LOG, P_CANARY),
  link(P_LOG, P_OLD_CANARY),
  link(P_LOG, P_DEPENDS),
  link(P_LOG, P_INC_41),
  link(P_START, P_INDEX),
  link(P_START, P_HEALTH),
  link(P_START, P_AGENTS),
  ...[P_POOL, P_CANARY, P_DEPENDS, P_OLD_CANARY, P_CHECKOUT, P_DB, P_INC_41, P_INC_47, P_IMP_POOL, P_IMP_CANARY].map((to) => link(P_INDEX, to)),
  link(P_HEALTH, P_CANARY),
  link(P_HEALTH, P_DEPENDS),
  link(P_POOL, P_CHECKOUT),
  link(P_POOL, P_INC_41),
  link(P_POOL, P_INC_47),
  link(P_POOL, P_DEPENDS),
  link(P_POOL, P_CANARY),
  link(P_CANARY, P_POOL),
  link(P_CANARY, P_CHECKOUT),
  link(P_CANARY, P_INC_47),
  link(P_CANARY, P_OLD_CANARY),
  link(P_DEPENDS, P_DB),
  link(P_DEPENDS, P_CHECKOUT),
  link(P_DEPENDS, P_INC_41),
  link(P_OLD_CANARY, P_CANARY),
  link(P_OLD_CANARY, P_INC_41),
  link(P_CHECKOUT, P_DB),
  link(P_CHECKOUT, P_POOL),
  link(P_CHECKOUT, P_CANARY),
  link(P_CHECKOUT, P_INC_41),
  link(P_CHECKOUT, P_INC_47),
  link(P_DB, P_CHECKOUT),
  link(P_DB, P_DEPENDS),
  link(P_INC_41, P_POOL),
  link(P_INC_41, P_DEPENDS),
  link(P_INC_41, P_CHECKOUT),
  link(P_INC_47, P_POOL),
  link(P_INC_47, P_CANARY),
  link(P_INC_47, P_CHECKOUT),
  link(P_INC_47, P_IMP_POOL),
  link(P_INC_47, P_IMP_CANARY),
  link(P_IMP_POOL, P_POOL),
  link(P_IMP_POOL, P_INC_47),
  link(P_IMP_CANARY, P_CANARY),
  link(P_IMP_CANARY, P_INC_47),
];

export const VAULT_TREE: VaultTree = {
  generatedAt: '2026-10-02T09:00:00.000Z',
  org: { slug: 'acme', name: 'Acme' },
  pages: VAULT_PAGES,
  links: VAULT_LINKS,
};

/** A brain that has learned nothing yet: the start page, the schema, the reports and the skills. */
export const EMPTY_VAULT_TREE: VaultTree = {
  generatedAt: '2026-10-02T09:00:00.000Z',
  org: { slug: 'acme', name: 'Acme' },
  pages: VAULT_PAGES.filter((p) => !['lesson', 'resource', 'incident', 'improvement'].includes(p.kind)),
  links: [link(P_START, P_INDEX), link(P_START, P_HEALTH), link(P_START, P_AGENTS)],
};

const title = (path: string): string => VAULT_PAGES.find((p) => p.path === path)?.title ?? path;
const ref = (path: string): { path: string; title: string } => ({ path, title: title(path) });

const POOL_MARKDOWN = `# ${POOL.title}

${POOL.summary}

## Why incident memory believes this

Three incidents showed the same sequence: the pool size reached zero, readiness failed, and the service restarted until the value was put back. No incident showed checkout-api surviving a pool of zero.

## Evidence

> [!quote] ACME-41, 12 September 2026
> checkout-api pods restart every 40 seconds; the readiness probe fails on "pool exhausted, size=0".
>
> [[${L(P_INC_41)}#^ev-18|Read this finding on ACME-41]]

> [!quote] ACME-41, 12 September 2026
> Config diff at 10:02 sets DB_POOL_SIZE from 20 to 0 for checkout-api.
>
> [[${L(P_INC_41)}#^ev-23|Read this finding on ACME-41]]

> [!quote] ACME-47, 28 September 2026
> The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.
>
> [[${L(P_INC_47)}#^ev-12|Read this finding on ACME-47]]

## Connected to

- confirms [[${L(P_DEPENDS)}]]: both rest on the same crash in ACME-41.
- refined by [[${L(P_CANARY)}]]: adds how a bad pool size got past the deploy gate.

## How it changed

| Date | What happened |
| --- | --- |
| 2026-09-28 | Refined after [[${L(P_INC_47)}\\|ACME-47]]: an unset pool size is read as zero. |
| 2026-09-20 | Supported again by ACME-44. |
| 2026-09-12 | Learned from [[${L(P_INC_41)}\\|ACME-41]]. |

## Used in

Offered to three later investigations. It helped in two. More in the [reliability handbook](https://handbook.example.com/reliability/pools).
`;

export const POOL_PAGE: VaultPage = {
  path: P_POOL,
  title: POOL.title,
  kind: 'lesson',
  properties: {
    type: 'lesson',
    title: POOL.title,
    aliases: ['A pool of zero crash-loops checkout'],
    tags: ['lesson/stability', 'maturity/established'],
    lens: 'stability',
    maturity: 'established',
    status: 'active',
    contested: false,
    incident_count: 3,
    evidence_count: 4,
    uses: 3,
    helped: 2,
    resource: `[[${L(P_CHECKOUT)}]]`,
    incidents: [`[[${L(P_INC_41)}]]`, `[[${L(P_INC_47)}]]`],
    created: '2026-09-12',
    updated: '2026-09-28',
    last_confirmed: '2026-09-28',
    landfall_url: 'https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo&view=list',
  },
  markdown: POOL_MARKDOWN,
  raw: `---\ntype: lesson\ntitle: ${POOL.title}\n---\n\n${POOL_MARKDOWN}`,
  entryId: POOL.id,
  outgoing: [ref(P_CHECKOUT), ref(P_INC_41), ref(P_INC_47), ref(P_DEPENDS), ref(P_CANARY)],
  backlinks: [
    { ...ref(P_INDEX), context: `- [[${L(P_POOL)}]]: ${POOL.summary}` },
    { ...ref(P_LOG), context: `## [2026-09-28] refined | ${POOL.title}` },
    { ...ref(P_CHECKOUT), context: `- [[${L(P_POOL)}]] (established)` },
    { ...ref(P_INC_41), context: `- **New** [[${L(P_POOL)}]]` },
    { ...ref(P_INC_47), context: `- **Refined** [[${L(P_POOL)}]]` },
    { ...ref(P_CANARY), context: `- refines [[${L(P_POOL)}]]: adds how a bad pool size got past the deploy gate.` },
    { ...ref(P_IMP_POOL), context: `Lesson: [[${L(P_POOL)}]]` },
  ],
};

const INC_41_MARKDOWN = `# ACME-41 Checkout 5xx after a config change

Checkout returned errors for 27 minutes after a config change set the database pool size of checkout-api to zero.

## How we got here

1. A config change went out at 10:02.
2. checkout-api pods began to restart in a loop.
3. The change was reverted and checkout recovered.

## What was found

> [!quote] Finding 18
> checkout-api pods restart every 40 seconds; the readiness probe fails on "pool exhausted, size=0".
> ^ev-18

> [!quote] Finding 23
> Config diff at 10:02 sets DB_POOL_SIZE from 20 to 0 for checkout-api.
> ^ev-23

## Lessons

- **New** [[${L(P_POOL)}]]
- **New** [[${L(P_DEPENDS)}]]

## About

[[${L(P_CHECKOUT)}]]
`;

export const INC_41_PAGE: VaultPage = {
  path: P_INC_41,
  title: title(P_INC_41),
  kind: 'incident',
  properties: {
    type: 'incident',
    title: title(P_INC_41),
    tags: ['incident'],
    status: 'resolved',
    opened: '2026-09-12',
    resolved: '2026-09-12',
    landfall_url: 'https://app.landfalls.ai/?warroom=1&slug=acme',
  },
  markdown: INC_41_MARKDOWN,
  raw: `---\ntype: incident\n---\n\n${INC_41_MARKDOWN}`,
  incidentId: INC_41.incidentId,
  outgoing: [ref(P_POOL), ref(P_DEPENDS), ref(P_CHECKOUT)],
  backlinks: [
    { ...ref(P_POOL), context: `> [[${L(P_INC_41)}#^ev-18|Read this finding on ACME-41]]` },
    { ...ref(P_DEPENDS), context: `> [[${L(P_INC_41)}#^ev-18|Read this finding on ACME-41]]` },
    { ...ref(P_CHECKOUT), context: `- [[${L(P_INC_41)}]]` },
    { ...ref(P_INDEX), context: `- [[${L(P_INC_41)}]]: A config change set the pool size to zero.` },
  ],
};

const INC_47_MARKDOWN = `# ACME-47 Checkout errors after a canary deploy

## What was found

> [!quote] Finding 12
> The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.
> ^ev-12

> [!quote] Finding 14
> eu-west canary pods restart every 40 seconds; global 5xx is 0.4%.
> ^ev-14

## Lessons

- **Refined** [[${L(P_POOL)}]]
- **Contested** [[${L(P_CANARY)}]]

## Recommendations

- [[${L(P_IMP_POOL)}]]
- [[${L(P_IMP_CANARY)}]]
`;

export const INC_47_PAGE: VaultPage = {
  path: P_INC_47,
  title: title(P_INC_47),
  kind: 'incident',
  properties: { type: 'incident', title: title(P_INC_47), tags: ['incident'], status: 'resolved', opened: '2026-09-28', resolved: '2026-09-28' },
  markdown: INC_47_MARKDOWN,
  raw: INC_47_MARKDOWN,
  incidentId: INC_47.incidentId,
  outgoing: [ref(P_POOL), ref(P_CANARY), ref(P_CHECKOUT), ref(P_IMP_POOL), ref(P_IMP_CANARY)],
  backlinks: [{ ...ref(P_POOL), context: `> [[${L(P_INC_47)}#^ev-12|Read this finding on ACME-47]]` }],
};

const START_MARKDOWN = `# Start here

This is the incident memory of Acme: what the organization has learned from its incidents, written by Landfall after each one is resolved.

- [[index]] lists every page.
- [[health]] says what needs a look.
- [[AGENTS]] explains the layout for a person or an agent.

Your own notes go in the notes folder. Everything else is generated, so download again to refresh it.
`;

export const START_PAGE: VaultPage = {
  path: P_START,
  title: 'Start here',
  kind: 'start',
  properties: {},
  markdown: START_MARKDOWN,
  raw: START_MARKDOWN,
  outgoing: [ref(P_INDEX), ref(P_HEALTH), ref(P_AGENTS)],
  backlinks: [],
};

const CHECKOUT_MARKDOWN = `# checkout-api

The service that takes orders and writes them to payments-db.

## Depends on

- [[${L(P_DB)}]] (assumed from two incidents)

## Lessons about it

- [[${L(P_POOL)}]] (established)
- [[${L(P_CANARY)}]] (growing, contested)

## Incidents

- [[${L(P_INC_41)}]]
- [[${L(P_INC_47)}]]
`;

export const CHECKOUT_PAGE: VaultPage = {
  path: P_CHECKOUT,
  title: 'checkout-api',
  kind: 'resource',
  properties: {
    type: 'resource',
    title: 'checkout-api',
    tags: ['resource/service'],
    resource_type: 'service',
    assumed: false,
    incident_count: 3,
    depends_on: [`[[${L(P_DB)}]]`],
    used_by: [],
    incidents: [`[[${L(P_INC_41)}]]`, `[[${L(P_INC_47)}]]`],
  },
  markdown: CHECKOUT_MARKDOWN,
  raw: CHECKOUT_MARKDOWN,
  outgoing: [ref(P_DB), ref(P_POOL), ref(P_CANARY), ref(P_INC_41), ref(P_INC_47)],
  backlinks: [
    { ...ref(P_POOL), context: `resource: "[[${L(P_CHECKOUT)}]]"` },
    { ...ref(P_DB), context: `- [[${L(P_CHECKOUT)}]] depends on this.` },
  ],
};

export const BASE_RAW = `filters:
  and:
    - 'type == "lesson"'
views:
  - type: table
    name: Lessons by maturity
    order:
      - file.name
      - maturity
      - lens
      - incident_count
`;

export const BASE_PAGE: VaultPage = {
  path: P_BASE,
  title: 'Lessons',
  kind: 'view',
  properties: {},
  markdown: '',
  raw: BASE_RAW,
  outgoing: [],
  backlinks: [],
};

export const CANVAS_PAGE: VaultPage = {
  path: P_CANVAS,
  title: 'Architecture',
  kind: 'canvas',
  properties: {},
  markdown: '',
  raw: JSON.stringify(
    {
      nodes: [
        { id: 'checkout-api', type: 'file', file: P_CHECKOUT, x: 0, y: 0, width: 260, height: 80 },
        { id: 'payments-db', type: 'file', file: P_DB, x: 0, y: 200, width: 260, height: 80 },
      ],
      edges: [{ id: 'e1', fromNode: 'checkout-api', toNode: 'payments-db', label: 'depends on' }],
    },
    null,
    2,
  ),
  outgoing: [],
  backlinks: [],
};

const PAGES: Record<string, VaultPage> = {
  [P_POOL]: POOL_PAGE,
  [P_INC_41]: INC_41_PAGE,
  [P_INC_47]: INC_47_PAGE,
  [P_START]: START_PAGE,
  [P_CHECKOUT]: CHECKOUT_PAGE,
  [P_BASE]: BASE_PAGE,
  [P_CANVAS]: CANVAS_PAGE,
};

/**
 * The page a stubbed server answers with: the written ones above, and for any
 * other page of the tree a short generated one whose links follow the tree.
 * Null for a path the tree does not hold.
 */
export function fixturePage(path: string): VaultPage | null {
  const written = PAGES[path];
  if (written) return written;
  const listed = VAULT_PAGES.find((p) => p.path === path);
  if (!listed) return null;
  const outgoing = VAULT_LINKS.filter((l) => l.from === path).map((l) => ref(l.to));
  const backlinks = VAULT_LINKS.filter((l) => l.to === path).map((l) => ({ ...ref(l.from), context: `- [[${L(path)}]]` }));
  if (!/\.md$/.test(path)) return { path, title: listed.title, kind: listed.kind, properties: {}, markdown: '', raw: '{\n  "types": { "maturity": "text", "contested": "checkbox", "updated": "date" }\n}\n', outgoing: [], backlinks: [] };
  const markdown = `# ${listed.title}\n\n${listed.summary}\n\n${outgoing.map((o) => `- [[${L(o.path)}]]`).join('\n')}\n`;
  return {
    path,
    title: listed.title,
    kind: listed.kind,
    properties: listed.maturity ? { type: listed.kind, maturity: listed.maturity, lens: listed.lens ?? '', status: listed.status ?? '' } : { type: listed.kind },
    markdown,
    raw: markdown,
    outgoing,
    backlinks,
  };
}

/** What a stubbed server answers for a path that is not there. */
export const NOT_FOUND_BODY = {
  message: 'No such page',
  nearest: [ref(P_POOL), ref(P_CHECKOUT)],
};

/** An earlier title of the pool lesson: the server answers with the page it became. */
export const POOL_OLD_PATH = 'lessons/A pool of zero crash-loops checkout.md';
export const POOL_REDIRECTED: VaultPage = { ...POOL_PAGE, redirectedFrom: 'A pool of zero crash-loops checkout' };
