// meta.ts: the pages that are about the vault itself: the start page, the
// schema (`AGENTS.md`), the index, the change log, the health report and the
// README of the folder kept for people's own notes.
import type { VaultContext } from './context';
import { PROPERTY_TYPES } from './frontmatter';
import { isMarkdown, wikiLinksIn } from './links';
import { isContested, isRetired } from './pages';
import { byText, day, dayTime, mdText, oneLine, plural } from './text';
import type { VaultFile } from './types';

const DAY_MS = 86_400_000;
const STALE_DAYS = 30;

function file(path: string, kind: VaultFile['kind'], title: string, summary: string, lines: string[]): VaultFile {
  return { path, kind, title, summary, content: `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n` };
}

// ── log.md ─────────────────────────────────────────────────────────────────

interface LogEntry {
  at: string;
  action: string;
  path: string;
  title: string;
  note: string;
  tie: number;
}

const ACTIONS: Record<string, string> = {
  'memory.entry.corroborated': 'supported again',
  'memory.entry.revised': 'refined',
  'memory.entry.superseded': 'replaced',
  'memory.entry.evidence_withdrawn': 'evidence withdrawn',
  'memory.entry.corrected': 'corrected by a person',
  'memory.entry.downgraded': 'retired',
  'memory.entry.reinstated': 'back in force',
  'memory.entry.conflict_flagged': 'contested',
};

function logEntries(ctx: VaultContext, files: readonly VaultFile[]): LogEntry[] {
  const titleOf = new Map(files.map((f) => [f.path, f.title]));
  const entries: LogEntry[] = [];
  for (const lesson of ctx.lessons) {
    const path = ctx.lessonPath.get(lesson.id)!;
    for (const item of lesson.history) {
      let action = ACTIONS[item.type];
      if (item.type === 'memory.entry.created') action = oneLine(lesson.addedByName) ? 'added by a person' : lesson.kind === 'lesson' ? 'learned' : 'recorded';
      // A recorded relation is on the lesson's page; it is not a change to what the lesson says.
      if (!action) continue;
      entries.push({ at: item.at, action, path, title: titleOf.get(path) ?? oneLine(lesson.title), note: oneLine(item.summary), tie: item.seq });
    }
  }
  for (const incident of ctx.incidents) {
    const path = ctx.incidentPath.get(incident.id)!;
    const r = incident.review;
    entries.push({
      at: r.createdAt,
      action: 'reviewed',
      path,
      title: titleOf.get(path) ?? oneLine(incident.displayId),
      note: `The learning review found ${plural(r.lessons.length, 'lesson')} and made ${plural(r.recommendations.length, 'recommendation')}.`,
      tie: 0,
    });
  }
  return entries.sort((a, b) => byText(b.at, a.at) || byText(a.path, b.path) || b.tie - a.tie || byText(a.action, b.action));
}

export function renderLog(ctx: VaultContext, files: readonly VaultFile[]): VaultFile {
  const entries = logEntries(ctx, files);
  const lines = [
    '# Log',
    '',
    'What changed in incident memory, newest first. Each entry is one change to one page, under a heading of the form `## [YYYY-MM-DD] action | page title`. The actions are: learned, recorded, added by a person, supported again, refined, replaced, contested, evidence withdrawn, corrected by a person, retired, back in force, and reviewed (an incident got its learning review).',
    '',
  ];
  if (entries.length === 0) lines.push('Nothing has changed yet: incident memory holds no lesson and no reviewed incident.', '');
  for (const entry of entries) {
    lines.push(`## [${day(entry.at) || '0000-00-00'}] ${entry.action} | ${mdText(entry.title)}`);
    lines.push(`${ctx.wiki(entry.path, entry.title)}${entry.note ? `: ${mdText(entry.note)}` : ''}`, '');
  }
  return file('log.md', 'log', 'Log', `What changed, newest first. ${plural(entries.length, 'entry', 'entries')}.`, lines);
}

// ── health.md ──────────────────────────────────────────────────────────────

export function renderHealth(ctx: VaultContext, entityFiles: readonly VaultFile[]): VaultFile {
  const now = Date.parse(ctx.input.generatedAt);
  const olderThan = (iso: string | null | undefined): boolean => {
    const t = Date.parse(iso ?? '');
    return !Number.isNaN(t) && !Number.isNaN(now) && now - t > STALE_DAYS * DAY_MS;
  };
  const ageDays = (iso: string): number => Math.floor((now - Date.parse(iso)) / DAY_MS);

  const live = ctx.lessons.filter((l) => !isRetired(l));
  const contested = live.filter(isContested);
  const withdrawn = live.filter((l) => l.evidence.some((e) => !e.stillAdmitted));
  const staleSeedlings = live.filter((l) => l.maturity === 'seedling' && olderThan(l.createdAt));
  const thinResources = ctx.resources.filter((r) => r.assumed && new Set(r.evidence.map((e) => e.incidentId)).size <= 1);
  const oldImprovements = ctx.improvements.filter((i) => oneLine(i.status).toLowerCase() === 'open' && olderThan(i.createdAt));

  // "Nothing links to it" is asked of the content pages only: the index links
  // to every page, so counting it would make the rule say nothing.
  const byPath = new Map(entityFiles.map((f) => [f.path, f]));
  const linkedTo = new Set<string>();
  for (const from of entityFiles) {
    if (!isMarkdown(from.path)) continue;
    for (const link of wikiLinksIn(from.content)) {
      const to = byPath.get(`${link.target}.md`);
      if (to && to.path !== from.path) linkedTo.add(to.path);
    }
  }
  const orphans = entityFiles.filter((f) => !linkedTo.has(f.path)).sort((a, b) => byText(a.path, b.path));

  const total = contested.length + withdrawn.length + staleSeedlings.length + orphans.length + thinResources.length + oldImprovements.length;
  const lines: string[] = [
    '# Health',
    '',
    `A report made by rule, with no model, when this vault was generated (${dayTime(ctx.input.generatedAt) || 'time unknown'}). Each section lists the pages a rule picked out and says what would resolve them. ${total === 0 ? 'No rule picked anything out.' : `${plural(total, 'item')} in all.`}`,
    '',
  ];

  const section = (heading: string, rule: string, resolve: string, items: string[]): void => {
    lines.push(`## ${heading}`, '', rule, '');
    if (items.length === 0) {
      lines.push('Nothing here.', '');
      return;
    }
    lines.push(...items, '', `**What would resolve these:** ${resolve}`, '');
  };

  section(
    'Contested lessons',
    'An active lesson that another active lesson contradicts or replaces. A contested lesson cannot become established, however much supports it.',
    'a later incident that supports one side, or an administrator retiring the lesson that no longer holds. Read both pages and their evidence before trusting either.',
    contested.map((l) => `- ${ctx.lessonLink(l.id)}`),
  );
  section(
    'Lessons resting on withdrawn evidence',
    'An active lesson with at least one finding that was withdrawn after the lesson was learned. The withdrawn finding no longer counts as support.',
    'new admitted findings from a later incident, or an administrator retiring the lesson if what remains does not carry it.',
    withdrawn.map((l) => `- ${ctx.lessonLink(l.id)}: ${plural(l.evidence.filter((e) => !e.stillAdmitted).length, 'withdrawn finding')}, ${plural(l.evidenceCount, 'finding')} still standing`),
  );
  section(
    `Seedlings older than ${STALE_DAYS} days`,
    `A lesson only one incident supports, learned more than ${STALE_DAYS} days ago and never confirmed since.`,
    'a second incident that supports it, or the lesson helping in a later incident. If it describes something that will not recur, an administrator can retire it.',
    staleSeedlings.map((l) => `- ${ctx.lessonLink(l.id)}: learned ${day(l.createdAt)}, ${ageDays(l.createdAt)} days ago`),
  );
  section(
    'Pages nothing links to',
    'A lesson, resource, incident or improvement page that no other lesson, resource, incident or improvement page links to. The index and this report are not counted.',
    'a later incident that touches the same resource or supports the same lesson. A resource known only from inventory, with no incident behind it, is expected here.',
    orphans.map((f) => `- ${ctx.wiki(f.path, f.title)}`),
  );
  section(
    'Resources assumed from one incident only',
    'A resource incident memory knows only from incidents, and from a single one. It is an assumption, not a fact about the architecture.',
    'a second incident that names the resource, an inventory pass that finds it, or a document that describes it.',
    thinResources.map((r) => `- ${ctx.resourceLink(r.id)}`),
  );
  section(
    `Improvements open for more than ${STALE_DAYS} days`,
    `A recommendation from a learning review that is still open more than ${STALE_DAYS} days after it was made.`,
    'a person doing the work and marking it done, or dismissing it with the reason. Landfall tracks improvements; it never carries one out.',
    oldImprovements.map((i) => `- ${ctx.improvementLink(i.id)}: open since ${day(i.createdAt)}, ${ageDays(i.createdAt)} days${oneLine(i.ownerName) ? `, owner ${mdText(i.ownerName)}` : ', no owner'}`),
  );

  return file('health.md', 'health', 'Health', total === 0 ? 'A rule-based report. Nothing needs attention.' : `A rule-based report. ${plural(total, 'item')} to look at.`, lines);
}

// ── index.md ───────────────────────────────────────────────────────────────

const FOLDER_ORDER = ['lessons', 'resources', 'incidents', 'improvements', 'notes', 'views', 'maps', 'skills'];
const FOLDER_WORDS: Record<string, string> = {
  lessons: 'What incident memory believes, one page per lesson. Retired lessons stay, marked.',
  resources: 'The architecture incident memory has pieced together, one page per resource.',
  incidents: 'Incidents that have a learning review, each with its findings quoted.',
  improvements: 'Recommendations from learning reviews, tracked until someone does them.',
  notes: "People's own notes. Landfall generates nothing here except the README.",
  views: 'Table views over the pages (Obsidian Bases).',
  maps: 'The architecture as a canvas.',
  skills: 'Instructions for an agent working with this vault.',
};

function topFolder(path: string): string {
  const slash = path.indexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

export function renderIndex(ctx: VaultContext, files: readonly VaultFile[], redirectCount = 0): VaultFile {
  const listed = files.filter((f) => f.kind !== 'config' && f.kind !== 'redirect' && f.path !== 'index.md');
  const lines: string[] = [
    '# Index',
    '',
    `Every page of the incident memory of ${mdText(ctx.input.org.name)}, one line each, grouped by folder. ${plural(listed.length + 1, 'page')}, generated ${dayTime(ctx.input.generatedAt) || 'at an unknown time'}.`,
    '',
    '## Start',
    '',
  ];
  const entry = (f: VaultFile): string => `- ${ctx.wiki(f.path, f.title)}: ${mdText(f.summary)}`;
  for (const f of listed.filter((x) => topFolder(x.path) === '')) lines.push(entry(f));
  lines.push('');
  for (const folder of FOLDER_ORDER) {
    const inFolder = listed.filter((f) => topFolder(f.path) === folder);
    lines.push(`## ${folder} (${inFolder.length})`, '', FOLDER_WORDS[folder], '');
    if (inFolder.length === 0) lines.push('Nothing here yet.', '');
    else lines.push(...inFolder.map(entry), '');
  }
  lines.push('## Not listed above', '', '- `.obsidian/types.json`: the type of each property, so Obsidian shows dates as dates and counts as numbers. It carries no workspace state, plugin or theme.');
  if (redirectCount > 0) {
    lines.push(
      `- ${plural(redirectCount, 'redirect page')} under \`lessons/\`: a one-line page at an earlier name of a renamed lesson, with \`type: redirect\`, that links to the lesson. ${redirectCount === 1 ? 'It is' : 'They are'} not counted as ${redirectCount === 1 ? 'a lesson' : 'lessons'}.`,
    );
  }
  return file('index.md', 'index', 'Index', `Every page, one line each, grouped by folder. ${plural(listed.length + 1, 'page')}.`, lines);
}

// ── Start here.md ──────────────────────────────────────────────────────────

export function renderStart(ctx: VaultContext): VaultFile {
  const live = ctx.lessons.filter((l) => !isRetired(l)).length;
  const retired = ctx.lessons.length - live;
  const empty = ctx.lessons.length + ctx.resources.length + ctx.incidents.length + ctx.improvements.length === 0;
  const org = mdText(ctx.input.org.name);
  const lines: string[] = [
    '# Start here',
    '',
    `This vault is the incident memory of ${org}: what the organization has learned from its incidents, written as pages that link to each other. Landfall generated it on ${dayTime(ctx.input.generatedAt) || 'an unknown date'}. Nobody maintains it by hand. After every incident a learning pass reads the findings the room admitted and updates incident memory, and this vault is a rendering of what incident memory holds.`,
    '',
    empty
      ? 'Incident memory is empty so far. Lessons, resources, incidents and improvements appear here after the first incident is closed and reviewed.'
      : `It holds ${plural(live, 'lesson')} in force${retired > 0 ? ` and ${retired} retired` : ''}, ${plural(ctx.resources.length, 'resource')}, ${plural(ctx.incidents.length, 'reviewed incident')} and ${plural(ctx.improvements.length, 'improvement')}.`,
    '',
    `[Open incident memory in Landfall](${ctx.brainUrl()})`,
    '',
    '## Where to go',
    '',
    `- ${ctx.wiki('index.md', 'Index')}: every page, one line each.`,
    `- ${ctx.wiki('health.md', 'Health')}: what needs attention, found by rule.`,
    `- ${ctx.wiki('log.md', 'Log')}: what changed, newest first.`,
    `- ${ctx.wiki('views/Lessons.base', 'Lessons')}: lessons in a table, grouped by maturity.`,
    `- ${ctx.wiki('views/Resources.base', 'Resources')}: resources in a table, assumed and known.`,
    `- ${ctx.wiki('views/Improvements.base', 'Improvements')}: recommendations, open ones first.`,
    `- ${ctx.wiki('maps/Architecture.canvas', 'Architecture')}: the resources and what depends on what, as a canvas.`,
    `- ${ctx.wiki('AGENTS.md', 'AGENTS')}: the schema. Read it before changing or automating anything here.`,
    `- ${ctx.wiki('notes/README.md', 'Your own notes')}: the one folder that is yours.`,
    '',
    '## How to read it',
    '',
    '- A **lesson** says one thing the organization believes, why, and which findings it rests on. Every quoted finding links to the exact quote on the page of the incident it came from.',
    '- A lesson has a **maturity**: seedling (one incident supports it), growing, established, or retired. Trust an established lesson more than a seedling, and read a contested one together with the lesson that disputes it.',
    '- A **resource** is a service, component, data store or external dependency. It is marked assumed when only incidents have shown it exists.',
    '- An **incident** page holds the learning review of that incident and the findings other pages cite.',
    '- An **improvement** is a recommendation a review made. Landfall tracks it; a person carries it out.',
    '',
    '## What is yours and what is generated',
    '',
    'Everything outside `notes/` is generated and is replaced the next time you download the vault. Do not edit it: your changes would be lost. Write in `notes/` and link from there to any page. A page keeps its name while its title does not change. When a lesson is reworded its page is renamed, and a one-line redirect page is left at the earlier name that links to the lesson, so a link you wrote to the earlier name still opens a page that leads there.',
    '',
    '## In Obsidian',
    '',
    '- Every page starts with its own heading. If you see a title twice, turn off Show inline title under Settings, Appearance.',
    '- The table views need the Bases core plugin and the architecture map needs Canvas. Both are on in a new vault.',
    '- A card on the architecture map shows one line about its resource. Open the card to read the whole page.',
    '',
    '## For an agent',
    '',
    `Read ${ctx.wiki('AGENTS.md', 'AGENTS')} first, then use the skills: ${['brain-schema', 'brain-query', 'brain-health', 'brain-review', 'brain-notes'].map((s) => ctx.wiki(`skills/${s}/SKILL.md`, s)).join(', ')}.`,
  ];
  return file('Start here.md', 'start', 'Start here', `What this vault is, how to read it, and where to begin. Generated ${day(ctx.input.generatedAt) || 'on an unknown date'}.`, lines);
}

// ── AGENTS.md ──────────────────────────────────────────────────────────────

const PROPERTY_NOTES: Record<string, { on: string; meaning: string }> = {
  type: { on: 'all four, redirect pages', meaning: '`lesson`, `resource`, `incident` or `improvement`. `redirect` on the one-line page left at an earlier name of a renamed lesson.' },
  title: { on: 'all four', meaning: 'The page title as Landfall holds it. The file name is derived from it.' },
  aliases: { on: 'lesson', meaning: 'Earlier titles of the lesson. Obsidian offers them in search and in link completion. A link written to an earlier name is served by the redirect page left there, not by this property.' },
  tags: { on: 'all four', meaning: 'Nested tags such as `lesson/stability`, `maturity/growing`, `resource/assumed`, `priority/p1`.' },
  lens: { on: 'lesson', meaning: '`architecture`, `stability`, `continuity` or `response`: what kind of thing the lesson is about.' },
  maturity: { on: 'lesson', meaning: '`seedling`, `growing`, `established` or `retired`. See the ladder below.' },
  status: { on: 'lesson, improvement, incident', meaning: 'Lesson: `active` or `retired`. Improvement: `open`, `done` or `dismissed`. Incident: its last recorded status.' },
  contested: { on: 'lesson', meaning: 'True when another active lesson contradicts or replaces it.' },
  incident_count: { on: 'lesson, resource', meaning: 'Distinct incidents behind the page.' },
  evidence_count: { on: 'lesson, resource', meaning: 'Quoted findings behind the page that still stand.' },
  uses: { on: 'lesson', meaning: 'Later incidents the lesson was offered to.' },
  helped: { on: 'lesson', meaning: 'Of those, the ones where it helped.' },
  resource: { on: 'lesson', meaning: 'The resource the lesson is about, as a quoted link.' },
  incidents: { on: 'lesson, resource, improvement', meaning: 'The incidents behind the page, as quoted links.' },
  resource_type: { on: 'resource', meaning: '`service`, `component`, `data_store` or `external_dependency`.' },
  assumed: { on: 'resource', meaning: 'True when the resource is known only from incidents.' },
  depends_on: { on: 'resource', meaning: 'Resources this one depends on, as quoted links.' },
  used_by: { on: 'resource', meaning: 'Resources that depend on this one, as quoted links.' },
  kind: { on: 'improvement', meaning: '`investigate`, `mitigate`, `repair`, `detect` or `prevent`.' },
  priority: { on: 'improvement', meaning: '`p1`, `p2` or `p3`.' },
  owner: { on: 'improvement', meaning: 'The name of the person who owns it, when one does.' },
  tracker: { on: 'improvement', meaning: "The address of the ticket in the team's own tracker." },
  lesson: { on: 'improvement', meaning: 'The lesson the recommendation follows from, as a quoted link.' },
  created: { on: 'lesson, improvement', meaning: 'When it was first learned or recommended.' },
  updated: { on: 'all four', meaning: 'When it last changed: a lesson was touched, a resource was last seen, an incident was reviewed, an improvement changed status.' },
  last_confirmed: { on: 'lesson', meaning: 'When the newest finding it still rests on was stated.' },
  opened: { on: 'incident', meaning: 'When the incident opened.' },
  resolved: { on: 'incident', meaning: 'When it was resolved.' },
  landfall_id: { on: 'all four', meaning: "Landfall's own id for the thing. Present in a downloaded vault only." },
  landfall_url: { on: 'all four', meaning: 'The address of this page in Landfall. Left out of a page read over the connector when the page is named differently there (a title that quotes an identifier is masked).' },
  name: { on: 'skills', meaning: "The skill's name (Agent Skills format)." },
  description: { on: 'skills', meaning: 'What the skill does and when to use it (Agent Skills format).' },
};

const TYPE_WORDS: Record<string, string> = {
  text: 'text',
  list: 'list',
  number: 'number',
  checkbox: 'checkbox',
  date: 'date (YYYY-MM-DD)',
  tags: 'tags',
  aliases: 'aliases',
};

export function renderSchema(ctx: VaultContext): VaultFile {
  const org = mdText(ctx.input.org.name);
  const lines: string[] = [
    '# AGENTS.md: how this vault is laid out',
    '',
    `This vault is the incident memory of ${org}, rendered by Landfall on ${dayTime(ctx.input.generatedAt) || 'an unknown date'}. It is a projection: Landfall's own store is the source of truth, and every page outside \`notes/\` is generated from it. Read this file before you answer from the vault, automate over it, or add to it.`,
    '',
    '## Layout',
    '',
    '| Path | What it holds |',
    '|---|---|',
    '| `Start here.md` | What the vault is and where to begin. |',
    '| `AGENTS.md` | This file: the schema. |',
    '| `index.md` | Every page, one line each, grouped by folder. Start a search here. |',
    '| `log.md` | What changed, newest first. |',
    '| `health.md` | A rule-based report of what needs attention. |',
    '| `lessons/<Title>.md` | One page per lesson incident memory holds, retired ones included. A renamed lesson also leaves a one-line redirect page at each earlier name. |',
    '| `resources/<key>.md` | One page per resource: service, component, data store or external dependency. |',
    '| `incidents/<Display id> <Title>.md` | One page per incident that has a learning review, with its findings quoted. |',
    '| `improvements/<Title>.md` | One page per tracked recommendation. |',
    '| `notes/` | Notes written by people. Nothing is generated here except `notes/README.md`. |',
    '| `views/*.base` | Table views over lessons, resources and improvements (Obsidian Bases). |',
    '| `maps/Architecture.canvas` | The architecture as a canvas (JSON Canvas 1.0). |',
    '| `skills/<name>/SKILL.md` | Instructions for an agent working with this vault (Agent Skills format). |',
    '| `.obsidian/types.json` | The type of each property. No workspace state, plugins or themes. |',
    '',
    '## What is generated and what is a person\'s',
    '',
    '- **Generated: never edit.** Every file outside `notes/`. Each download replaces these files, so an edit is lost the next time the vault is refreshed. To change what a lesson says, change it in Landfall (an administrator can correct or retire a lesson), or let the next incident teach incident memory.',
    '- **A person\'s: `notes/`.** Landfall writes only `notes/README.md` there. Everything else in `notes/` belongs to whoever wrote it and is left alone by a refresh, as long as the generated folders are replaced and `notes/` is kept.',
    '- **Names are stable.** A page keeps its file name while its title does not change. When a lesson is reworded its file is renamed. Its earlier titles are kept in `aliases`, which Obsidian uses for search and link completion, and a one-line page with `type: redirect` is left at each earlier name and links to the lesson. So a link written to the earlier name, for example from `notes/`, opens the redirect page, one step from the lesson. No redirect page is written where another page now has that name, or for an earlier name that carried a ` (2)` suffix. A redirect page is not listed in `index.md`, not counted as a lesson, and filtered out of the table views.',
    '- **File names.** The characters `* " \\ / < > : | ? # ^ [ ]` and the backtick become a space, typographic dashes and quotation marks are written as `-` and `\'` and an ellipsis is dropped, characters that cannot be seen (direction marks, zero-width characters) are removed, runs of spaces collapse, a trailing `.md` in a title is dropped, and a name is at most 120 characters and 200 bytes. Two pages that would share a name get ` (2)`, ` (3)`, the oldest keeping the plain name.',
    '',
    '## Properties',
    '',
    'Properties are flat, and a name has one type across the whole vault. A link inside a property is always quoted.',
    '',
    '| Name | Type | On | Meaning |',
    '|---|---|---|---|',
  ];
  for (const name of Object.keys(PROPERTY_TYPES)) {
    const note = PROPERTY_NOTES[name] ?? { on: '', meaning: '' };
    lines.push(`| \`${name}\` | ${TYPE_WORDS[PROPERTY_TYPES[name]]} | ${note.on} | ${note.meaning} |`);
  }
  lines.push(
    '',
    '## Relation words',
    '',
    'A lesson can be related to another lesson. The relation is recorded with a reason, and shown under "Connected to" on both pages.',
    '',
    '| Word | Meaning | Seen from the other side |',
    '|---|---|---|',
    '| `confirms` | A later incident showed the same thing again. | confirmed by |',
    '| `refines` | It sharpens the other lesson: narrower, more exact, or with a condition added. | refined by |',
    '| `contradicts` | It says the other lesson does not hold. Both stay, and the other is marked contested. | contradicted by |',
    '| `replaces` | It takes the place of the other lesson, which is retired or contested. | replaced by |',
    '',
    '## The maturity ladder',
    '',
    'Maturity is derived every time incident memory is read. It is never typed in, so it cannot go stale.',
    '',
    '| Maturity | Rule |',
    '|---|---|',
    '| `seedling` | One incident supports it and it has not helped anywhere yet. Treat it as a lead. |',
    '| `growing` | Two incidents support it, or it helped in a later incident, or a person added it by hand. |',
    '| `established` | Three or more incidents support it, or two incidents and at least one later incident where it helped. A contested lesson is never established. |',
    '| `retired` | No longer in force: an administrator retired it, the findings it rested on were withdrawn, or a later lesson replaced it. It stays in the vault with its history. An entry that was given an expiry date and has passed it is not in the vault, as it is no longer listed in Landfall. |',
    '',
    'Independence is counted by incident. The same incident read twice is one.',
    '',
    '## How evidence is cited',
    '',
    '- A finding is a statement a war room admitted during an incident. Landfall copies its words; no model rewrites a quote.',
    '- On an incident page, each quoted finding is a quote callout followed by a block id on a line of its own, of the form `^ev-<seq>`, where `<seq>` is the finding\'s place on the incident\'s timeline.',
    '- A lesson or a resource cites a finding as a blockquote followed by a link to that block, for example `[[incidents/Acme 3 Checkout errors#^ev-5|Acme 3, finding 5]]`.',
    '- A finding that was withdrawn later is still shown, marked **Withdrawn**. It no longer counts as support.',
    '- A finding from an incident that has no learning review is named in plain words, without a link, because that incident has no page.',
    '',
    '## Links',
    '',
    '- Internal links are wiki links with the full path and no extension, for example `[[lessons/Title]]`, with a label where the label differs: `[[lessons/Title|Title]]`.',
    '- A canvas or a view is linked with its extension: `[[maps/Architecture.canvas]]`.',
    '- External addresses are ordinary Markdown links.',
    '',
    '## The log',
    '',
    '`log.md` is newest first. Each entry is a heading `## [YYYY-MM-DD] action | page title` followed by one line that links the page and says what happened. The heading is easy to search: every entry of one day starts with `## [` and that date.',
    '',
    '## Answering from this vault',
    '',
    '1. Start at `index.md`. Find the pages by name, then follow links.',
    '2. Cite the page path and quote the finding a claim rests on.',
    '3. Say how mature a lesson is. Do not present a seedling or a contested lesson as settled.',
    '4. A lesson describes past incidents. It is a lead for a current one, never its cause.',
    '5. When the vault has nothing on a question, say that it does not know.',
  );
  return file('AGENTS.md', 'schema', 'AGENTS', 'The schema: layout, properties, relation words, the maturity ladder, what is generated and what is yours.', lines);
}

// ── notes/README.md ────────────────────────────────────────────────────────

export function renderNotesReadme(ctx: VaultContext): VaultFile {
  const lines = [
    '# Your own notes',
    '',
    'This folder is yours. Landfall generates nothing here except this file, and it never reads what you write.',
    '',
    '## How to use it',
    '',
    '- Write one note per thought, in this folder or in folders you make under it.',
    `- Link to any generated page by its path, for example a lesson from the ${ctx.wiki('index.md', 'Index')}. Your note then shows up under that page's backlinks in Obsidian.`,
    '- Do not edit pages outside this folder. They are replaced on the next download and your edit would be lost.',
    '- If you disagree with a lesson, write why here and link the lesson. To change the lesson itself, an administrator corrects or retires it in Landfall.',
    '',
    '## Refreshing the vault',
    '',
    'Download the vault again from Landfall and replace every file and folder except `notes/`. A page keeps its name while its title does not change. A reworded lesson is renamed, and a one-line redirect page is left at its earlier name, so a link from your notes to that name opens a page that links to the lesson. Point the link at the new name when you next edit the note.',
  ];
  return file('notes/README.md', 'note', 'Your own notes', "The folder for people's own notes. Nothing else is generated here.", lines);
}
