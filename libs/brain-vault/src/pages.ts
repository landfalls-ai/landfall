// pages.ts: the four kinds of page the brain's content becomes: a lesson, a
// resource, an incident and an improvement (contracts/vault.md section 1,
// spec FR-004 and FR-005).
import type { VaultContext } from './context';
import { writeFrontmatter, type PropertyValue } from './frontmatter';
import { sanitizeFileName } from './names';
import { byText, clip, day, dayTime, duration, mdParagraphs, mdText, oneLine, plural, propText, tagPart } from './text';
import type { VaultArchitectureEvidence, VaultDependency, VaultFile, VaultImprovement, VaultIncident, VaultLesson, VaultResource } from './types';

type Property = readonly [string, PropertyValue | null | undefined];

const SUMMARY_CHARS = 180;

function page(properties: Property[], body: string[]): string {
  return `${writeFrontmatter(properties)}\n${body.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

/**
 * A blockquote: the quoted paragraphs, then one attribution line. Each
 * paragraph goes through `mdText`, which also escapes a leading `[!`: on the
 * first line of a blockquote that marker would make the quote a callout.
 */
function quoteBlock(quote: string, attribution: string): string[] {
  const out: string[] = [];
  for (const paragraph of mdParagraphs(quote)) {
    if (out.length > 0) out.push('>');
    out.push(`> ${paragraph}`);
  }
  out.push('>', `> ${attribution}`, '');
  return out;
}

// ── lessons ────────────────────────────────────────────────────────────────

const RELATION_OUT: Record<string, string> = {
  confirms: 'confirms',
  refines: 'refines',
  contradicts: 'contradicts',
  replaces: 'replaces',
};
const RELATION_IN: Record<string, string> = {
  confirms: 'confirmed by',
  refines: 'refined by',
  contradicts: 'contradicted by',
  replaces: 'replaced by',
};

const OFFERED: Record<string, string> = {
  query: 'asked for by the investigating agent',
  'room-open': 'offered when the room opened',
};
const OUTCOME: Record<string, string> = {
  helped: 'it helped',
  did_not_apply: 'it did not apply',
  wrong: 'it was wrong there',
};

export function isRetired(lesson: VaultLesson): boolean {
  return lesson.maturity === 'retired';
}

export function isContested(lesson: VaultLesson): boolean {
  return !isRetired(lesson) && (lesson.contested || lesson.status === 'conflicted');
}

/** Earlier titles of a lesson, oldest first, without the current one. */
export function earlierTitles(lesson: VaultLesson): string[] {
  const current = oneLine(lesson.title).toLowerCase();
  const seen = new Set<string>([current]);
  const out: string[] = [];
  for (const item of [...lesson.history].sort((a, b) => a.seq - b.seq)) {
    const title = oneLine(item.previous?.title);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    out.push(title);
  }
  return out;
}

export function lessonSummary(lesson: VaultLesson): string {
  const statement = clip(oneLine(lesson.statement), SUMMARY_CHARS);
  return isRetired(lesson) ? `Retired. ${statement}` : statement;
}

export function renderLesson(ctx: VaultContext, lesson: VaultLesson): VaultFile {
  const path = ctx.lessonPath.get(lesson.id)!;
  const title = oneLine(lesson.title) || 'Untitled';
  const retired = isRetired(lesson);
  const contested = isContested(lesson);
  const resource = ctx.resourceForLesson(lesson);
  const lens = lesson.lens ? oneLine(lesson.lens) : '';

  // In the order the incidents opened, whatever order the input names them in.
  const sourceIds = new Set(lesson.sourceIncidents.map((s) => s.incidentId));
  const incidentLinks = ctx.incidents.filter((i) => sourceIds.has(i.id)).map((i) => ctx.wiki(ctx.incidentPath.get(i.id)!, i.displayId));

  const properties: Property[] = [
    ['type', 'lesson'],
    ['title', propText(title)],
    ['aliases', earlierTitles(lesson).map(propText)],
    ['tags', [`lesson/${tagPart(lens || lesson.kind)}`, `maturity/${tagPart(lesson.maturity)}`]],
    ['lens', propText(lens)],
    ['maturity', lesson.maturity],
    ['status', retired ? 'retired' : 'active'],
    ['contested', contested],
    ['incident_count', lesson.incidentCount],
    ['evidence_count', lesson.evidenceCount],
    ['uses', lesson.uses.total],
    ['helped', lesson.uses.helped],
    ['resource', resource ? ctx.wiki(ctx.resourcePath.get(resource.id)!, oneLine(resource.title) || resource.key) : null],
    ['incidents', incidentLinks],
    ['created', day(lesson.createdAt)],
    ['updated', day(lesson.updatedAt)],
    ['last_confirmed', day(lesson.lastConfirmedAt)],
    ['landfall_id', ctx.includeIds ? lesson.id : null],
    ['landfall_url', ctx.pageUrl(lesson.id, path)],
  ];

  const body: string[] = [`# ${mdText(title)}`, ''];
  for (const paragraph of mdParagraphs(lesson.statement)) body.push(paragraph, '');

  if (retired) {
    const replacement = lesson.supersededById && ctx.lessonById.has(lesson.supersededById) ? ` It was replaced by ${ctx.lessonLink(lesson.supersededById)}.` : '';
    body.push('> [!warning] Retired', `> This lesson is no longer in force. It stays here so its history is not lost.${replacement}`, '');
  }
  if (contested) {
    body.push('> [!warning] Contested', '> Another active lesson contradicts or replaces this one. See "Connected to" below.', '');
  }

  const about = resource
    ? `About ${ctx.resourceLink(resource.id)}.`
    : oneLine(lesson.subject.key)
      ? `About ${mdText(lesson.subject.key)} (${mdText(lesson.subject.type)}).`
      : '';
  const facts = [
    lens ? `**Lens:** ${mdText(lens)}.` : lesson.kind === 'fact' ? '**Kind:** a fact, not a learned lesson.' : '',
    `**Maturity:** ${lesson.maturity}.`,
    about,
  ].filter(Boolean);
  body.push(facts.join(' '), '');
  const usage =
    lesson.uses.total > 0
      ? `Offered to ${plural(lesson.uses.total, 'later incident')}: it helped in ${lesson.uses.helped}${lesson.uses.wrong > 0 ? ` and was wrong in ${lesson.uses.wrong}` : ''}.`
      : 'Not offered to a later incident yet.';
  body.push(`Rests on ${plural(lesson.incidentCount, 'incident')} and ${plural(lesson.evidenceCount, 'finding')}. ${usage}`, '');
  if (oneLine(lesson.addedByName)) body.push(`Added by a person: ${mdText(lesson.addedByName)}.`, '');
  if (lesson.humanCorrected) body.push('A person corrected this lesson. The learning pass adds support to it and no longer rewrites it.', '');

  body.push('## Why incident memory believes this', '');
  if (oneLine(lesson.reasoning)) {
    for (const paragraph of mdParagraphs(lesson.reasoning)) body.push(paragraph, '');
  } else {
    body.push('No reasoning is recorded for this lesson.', '');
  }
  const evidence = [...lesson.evidence].sort((a, b) => byText(a.at, b.at) || byText(a.incidentId, b.incidentId) || a.seq - b.seq);
  if (evidence.length === 0) body.push('No quoted finding is recorded for this lesson.', '');
  for (const e of evidence) {
    const stated = day(e.at) ? `, stated ${day(e.at)}` : '';
    const withdrawn = e.stillAdmitted ? '' : ' **Withdrawn:** this finding is no longer admitted and no longer counts as support.';
    body.push(...quoteBlock(e.quote, `From ${ctx.findingLink(e.incidentId, e.incidentDisplayId, e.seq, e.incidentTitle)}${stated}.${withdrawn}`));
  }

  body.push('## Connected to', '');
  const connections: string[] = [];
  const linked = new Set<string>();
  // By relation, then the other lesson's title, then its id: the input's own
  // order can tie (two relations recorded in one pass) and must not show.
  const otherTitle = (id: string): string => oneLine(ctx.lessonById.get(id)?.title).toLowerCase();
  const links = [...lesson.links].sort(
    (a, b) => byText(a.relation, b.relation) || byText(otherTitle(a.lessonId), otherTitle(b.lessonId)) || byText(a.lessonId, b.lessonId) || byText(a.direction, b.direction) || byText(a.reason, b.reason),
  );
  for (const link of links) {
    if (!ctx.lessonById.has(link.lessonId)) continue;
    linked.add(`${link.direction}:${link.relation}:${link.lessonId}`);
    const word = (link.direction === 'out' ? RELATION_OUT : RELATION_IN)[link.relation] ?? 'relates to';
    const reason = mdText(link.reason);
    connections.push(`- **${word}** ${ctx.lessonLink(link.lessonId)}${reason ? `: ${reason}` : ''}`);
  }
  // A lesson that superseded another always says so, link recorded or not, so
  // a retired lesson is reachable from what replaced it.
  for (const other of ctx.lessons) {
    if (other.supersededById === lesson.id && !linked.has(`out:replaces:${other.id}`)) connections.push(`- **replaces** ${ctx.lessonLink(other.id)}`);
  }
  if (lesson.supersededById && ctx.lessonById.has(lesson.supersededById) && !linked.has(`in:replaces:${lesson.supersededById}`)) {
    connections.push(`- **replaced by** ${ctx.lessonLink(lesson.supersededById)}`);
  }
  body.push(...(connections.length > 0 ? connections : ['No relation to another lesson is recorded.']), '');

  body.push('## How it changed', '');
  const history = [...lesson.history].sort((a, b) => a.seq - b.seq);
  if (history.length === 0) body.push('No history is recorded for this lesson.', '');
  for (const item of history) {
    const what = mdText(item.summary) || mdText(item.type);
    const who = oneLine(item.actor) ? ` (${mdText(item.actor)})` : '';
    body.push(`- ${day(item.at) || 'undated'}: ${what}${who}`);
    if (item.previous) {
      const earlierTitle = oneLine(item.previous.title);
      if (earlierTitle && earlierTitle !== title) body.push(`  - Earlier title: ${mdText(earlierTitle)}`);
      if (oneLine(item.previous.summary)) body.push(`  - Earlier wording: ${mdText(item.previous.summary)}`);
    }
  }
  body.push('');

  body.push('## Used in', '');
  const uses = [...lesson.usedIn].sort((a, b) => byText(b.at, a.at) || byText(a.incidentId, b.incidentId));
  if (uses.length === 0) body.push('Not offered to a later incident yet.', '');
  for (const use of uses) {
    const outcome = use.outcome ? (OUTCOME[use.outcome] ?? mdText(use.outcome)) : 'no outcome recorded yet';
    body.push(`- ${ctx.incidentLink(use.incidentId, use.incidentDisplayId)}${day(use.at) ? ` on ${day(use.at)}` : ''}, ${OFFERED[use.offeredVia] ?? 'offered'}: ${outcome}`);
  }

  return { path, content: page(properties, body), kind: 'lesson', title, summary: lessonSummary(lesson) };
}

// ── redirects ──────────────────────────────────────────────────────────────

/**
 * One small page at each earlier name of a renamed lesson, so that a link a
 * person wrote in their own notes to the old name (`[[lessons/Old title]]`)
 * still opens a page after the vault is downloaded again, and that page links
 * to the lesson. Obsidian's `aliases` do not do this: they feed search and
 * link completion, and a link written to a path that no longer exists stays
 * unresolved.
 *
 * A redirect page never takes a name a real page has, and the oldest lesson
 * wins when two had the same earlier title. An earlier title whose file name
 * was given a ` (2)` suffix cannot be known from the title and gets no page.
 */
export function renderRedirects(ctx: VaultContext): VaultFile[] {
  const taken = new Set([...ctx.lessonPath.values()].map((path) => path.toLowerCase()));
  const out: VaultFile[] = [];
  for (const lesson of ctx.lessons) {
    const now = oneLine(lesson.title) || 'Untitled';
    for (const earlier of earlierTitles(lesson)) {
      const name = sanitizeFileName(earlier, '');
      if (!name) continue;
      const path = `lessons/${name}.md`;
      if (taken.has(path.toLowerCase())) continue;
      taken.add(path.toLowerCase());
      out.push({
        path,
        kind: 'redirect',
        title: earlier,
        summary: clip(`An earlier name of the lesson ${now}.`, SUMMARY_CHARS),
        content: page(
          [
            ['type', 'redirect'],
            ['title', propText(earlier)],
          ],
          [`This lesson was renamed and is now ${ctx.lessonLink(lesson.id)}.`],
        ),
      });
    }
  }
  return out;
}

// ── resources ──────────────────────────────────────────────────────────────

const RESOURCE_TYPE_WORDS: Record<string, string> = {
  service: 'service',
  component: 'component',
  data_store: 'data store',
  external_dependency: 'external dependency',
};

function originWords(origins: readonly string[]): string {
  const words = [...new Set(origins)].sort(byText).map((o) => {
    if (o === 'incident') return 'incidents';
    if (o === 'document') return 'an uploaded document';
    if (o === 'manual') return 'a person who added it';
    return `the ${mdText(o)} inventory`;
  });
  if (words.length === 0) return 'no recorded source';
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function standing(target: { assumed: boolean; origins: readonly string[] }): string {
  return target.assumed ? '**Assumed:** known only from incidents so far.' : `**Known:** from ${originWords(target.origins)}.`;
}

function architectureQuotes(ctx: VaultContext, evidence: readonly VaultArchitectureEvidence[]): string[] {
  const out: string[] = [];
  for (const e of [...evidence].sort((a, b) => byText(a.at, b.at) || byText(a.incidentId, b.incidentId) || a.seq - b.seq)) {
    const stated = day(e.at) ? `, stated ${day(e.at)}` : '';
    const reasoning = mdText(e.reasoning);
    out.push(...quoteBlock(e.quote, `From ${ctx.findingLink(e.incidentId, e.incidentDisplayId, e.seq, e.incidentTitle)}${stated}.${reasoning ? ` ${reasoning}` : ''}`));
  }
  return out;
}

export function resourceSummary(resource: VaultResource): string {
  const type = RESOURCE_TYPE_WORDS[resource.type] ?? oneLine(resource.type).replace(/_/g, ' ');
  const text = oneLine(resource.summary);
  const lead = `${type.charAt(0).toUpperCase()}${type.slice(1)}, ${resource.assumed ? 'assumed from incidents' : 'known'}.`;
  return text ? `${lead} ${clip(text, SUMMARY_CHARS)}` : lead;
}

/** The block id of a resource page's one-line summary. The canvas card of the resource shows this block. */
export const RESOURCE_SUMMARY_BLOCK = 'summary';

export function renderResource(ctx: VaultContext, resource: VaultResource): VaultFile {
  const path = ctx.resourcePath.get(resource.id)!;
  const title = oneLine(resource.title) || oneLine(resource.key) || 'Untitled';
  const typeWords = RESOURCE_TYPE_WORDS[resource.type] ?? oneLine(resource.type).replace(/_/g, ' ');

  const byOtherTitle = (pick: (d: VaultDependency) => string) => (a: VaultDependency, b: VaultDependency) =>
    byText(ctx.resourcePath.get(pick(a)) ?? '', ctx.resourcePath.get(pick(b)) ?? '') || byText(a.id, b.id);
  const dependsOn = ctx.dependencies.filter((d) => d.fromId === resource.id && ctx.resourceById.has(d.toId)).sort(byOtherTitle((d) => d.toId));
  const usedBy = ctx.dependencies.filter((d) => d.toId === resource.id && ctx.resourceById.has(d.fromId)).sort(byOtherTitle((d) => d.fromId));
  const lessons = ctx.lessons.filter((l) => ctx.resourceForLesson(l)?.id === resource.id);

  const incidentIds = [...new Set(resource.evidence.map((e) => e.incidentId))];
  const incidentLinks = incidentIds
    .filter((id) => ctx.incidentById.has(id))
    .map((id) => ctx.wiki(ctx.incidentPath.get(id)!, ctx.incidentById.get(id)!.displayId))
    .sort(byText);
  const unique = (links: string[]): string[] => [...new Set(links)];

  const properties: Property[] = [
    ['type', 'resource'],
    ['title', propText(title)],
    ['tags', [`resource/${tagPart(resource.type)}`, resource.assumed ? 'resource/assumed' : 'resource/known']],
    ['resource_type', propText(resource.type)],
    ['assumed', resource.assumed],
    ['depends_on', unique(dependsOn.map((d) => ctx.resourceLink(d.toId)))],
    ['used_by', unique(usedBy.map((d) => ctx.resourceLink(d.fromId)))],
    ['incidents', incidentLinks],
    ['incident_count', incidentIds.length],
    ['evidence_count', resource.evidence.length],
    ['updated', day(resource.lastObservedAt)],
    ['landfall_id', ctx.includeIds ? resource.id : null],
    ['landfall_url', ctx.pageUrl(resource.id, path)],
  ];

  // One line that says what the resource is. It carries a block id so the architecture canvas can
  // show this line on the resource's card: a card that shows the whole page opens on its properties.
  const seen = incidentIds.length > 0 ? ` Seen in ${plural(incidentIds.length, 'incident')}.` : '';
  const taught = lessons.length > 0 ? ` ${plural(lessons.length, 'lesson')} about it.` : '';
  const body: string[] = [`# ${mdText(title)}`, '', `**Type:** ${mdText(typeWords)}. ${standing(resource)}${seen}${taught} ^${RESOURCE_SUMMARY_BLOCK}`, ''];
  if (oneLine(resource.summary)) for (const paragraph of mdParagraphs(resource.summary)) body.push(paragraph, '');

  body.push('## Why incident memory believes it exists', '');
  if (resource.evidence.length === 0) {
    body.push(`No incident finding is recorded for this resource. It is known from ${originWords(resource.origins)}.`, '');
  } else {
    body.push(...architectureQuotes(ctx, resource.evidence));
  }

  const dependencySection = (heading: string, list: VaultDependency[], other: (d: VaultDependency) => string, none: string): void => {
    body.push(`## ${heading}`, '');
    if (list.length === 0) {
      body.push(none, '');
      return;
    }
    for (const dependency of list) {
      body.push(`### ${ctx.resourceLink(other(dependency))}`, '', standing(dependency), '');
      if (dependency.evidence.length === 0) body.push('No incident finding is recorded for this dependency.', '');
      else body.push(...architectureQuotes(ctx, dependency.evidence));
    }
  };
  dependencySection('Depends on', dependsOn, (d) => d.toId, 'Nothing is recorded that this resource depends on.');
  dependencySection('Used by', usedBy, (d) => d.fromId, 'Nothing is recorded that depends on this resource.');

  body.push('## Lessons about it', '');
  if (lessons.length === 0) body.push('No lesson is filed under this resource.', '');
  for (const lesson of lessons) {
    const notes = [lesson.lens ? mdText(lesson.lens) : '', lesson.maturity].filter(Boolean).join(', ');
    body.push(`- ${ctx.lessonLink(lesson.id)} (${notes})`);
  }

  return { path, content: page(properties, body), kind: 'resource', title, summary: resourceSummary(resource) };
}

// ── incidents ──────────────────────────────────────────────────────────────

export function incidentTitle(incident: VaultIncident): string {
  const title = oneLine(incident.title);
  return title ? `${oneLine(incident.displayId)}: ${title}` : oneLine(incident.displayId);
}

export function incidentSummary(incident: VaultIncident): string {
  const r = incident.review;
  const parts = [
    `Reviewed ${day(r.createdAt) || 'on an unknown date'}`,
    plural(r.lessons.length, 'lesson'),
    plural(r.recommendations.length, 'recommendation'),
  ];
  return `${parts.join(', ')}.`;
}

export function renderIncident(ctx: VaultContext, incident: VaultIncident): VaultFile {
  const path = ctx.incidentPath.get(incident.id)!;
  const title = incidentTitle(incident);
  const review = incident.review;
  const status = oneLine(incident.status).toLowerCase();
  const cites = (evidence: ReadonlyArray<{ seq: number }>): string => {
    const seqs = [...new Set(evidence.map((e) => e.seq))].sort((a, b) => a - b);
    return seqs.length > 0 ? ` (${seqs.map((seq) => ctx.wiki(path, `finding ${seq}`, `^ev-${seq}`)).join(', ')})` : '';
  };

  const properties: Property[] = [
    ['type', 'incident'],
    ['title', propText(title)],
    ['tags', ['incident', ...(status ? [`incident/${tagPart(status)}`] : [])]],
    ['status', propText(status)],
    ['opened', day(incident.openedAt)],
    ['resolved', day(incident.resolvedAt)],
    ['updated', day(review.createdAt)],
    ['landfall_id', ctx.includeIds ? incident.id : null],
    ['landfall_url', ctx.pageUrl(incident.id, path)],
  ];

  const facts = [
    status ? `**Status:** ${mdText(status)}.` : '',
    day(incident.openedAt) ? `Opened ${day(incident.openedAt)}.` : '',
    day(incident.resolvedAt) ? `Resolved ${day(incident.resolvedAt)}.` : '',
  ].filter(Boolean);
  const body: string[] = [`# ${mdText(title)}`, ''];
  if (facts.length > 0) body.push(facts.join(' '), '');

  body.push('## Learning review', '');
  body.push(
    review.generatedBy === 'model'
      ? `Written by the learning pass on ${day(review.createdAt) || 'an unknown date'}, from the findings the room admitted.`
      : `Written on ${day(review.createdAt) || 'an unknown date'} without a model: the findings are listed as they were admitted, and no conclusion was drawn.`,
    '',
  );

  const proseSection = (heading: string, items: ReadonlyArray<{ text: string; evidence: ReadonlyArray<{ seq: number }> }>, ordered: boolean): void => {
    body.push(`### ${heading}`, '');
    if (items.length === 0) body.push('Nothing was recorded.', '');
    items.forEach((item, i) => body.push(`${ordered ? `${i + 1}.` : '-'} ${mdText(item.text)}${cites(item.evidence)}`));
    if (items.length > 0) body.push('');
  };
  proseSection('How we got here', review.narrative, true);
  proseSection('Contributing factors', review.contributingFactors, false);
  proseSection('What went well', review.wentWell, false);

  body.push(
    '### Stage durations',
    '',
    '| Stage | Duration |',
    '|---|---|',
    `| Acknowledge | ${duration(review.timings.acknowledgeMs)} |`,
    `| Diagnose | ${duration(review.timings.diagnoseMs)} |`,
    `| Mitigate | ${duration(review.timings.mitigateMs)} |`,
    `| Resolve | ${duration(review.timings.resolveMs)} |`,
    '',
  );

  body.push('### Lessons', '');
  if (review.lessons.length === 0) body.push('This incident taught no lesson.', '');
  for (const lesson of review.lessons) {
    body.push(`- ${ctx.lessonLink(lesson.lessonId, lesson.title)} (${mdText(lesson.lens)}, ${mdText(lesson.outcome)})${cites(lesson.evidence)}`);
  }
  if (review.lessons.length > 0) body.push('');

  body.push('### Architecture assumed', '');
  const { elements, relationships } = review.architecture;
  if (elements.length === 0 && relationships.length === 0) body.push('This incident revealed nothing about the architecture.', '');
  for (const element of elements) {
    const reasoning = mdText(element.reasoning);
    body.push(`- ${ctx.resourceLink(element.resourceId, element.title)} (${mdText(element.type.replace(/_/g, ' '))}${element.isNew ? ', new' : ''})${reasoning ? `: ${reasoning}` : ''}${cites(element.evidence)}`);
  }
  for (const relationship of relationships) {
    const dependency = relationship.dependencyId ? ctx.dependencies.find((d) => d.id === relationship.dependencyId) : undefined;
    const from = dependency ? ctx.resourceLink(dependency.fromId, relationship.fromTitle) : mdText(relationship.fromTitle);
    const to = dependency ? ctx.resourceLink(dependency.toId, relationship.toTitle) : mdText(relationship.toTitle);
    const reasoning = mdText(relationship.reasoning);
    body.push(`- ${from} depends on ${to}${relationship.isNew ? ' (new)' : ''}${reasoning ? `: ${reasoning}` : ''}${cites(relationship.evidence)}`);
  }
  if (elements.length + relationships.length > 0) body.push('');

  body.push('### Recommendations', '');
  if (review.recommendations.length === 0) body.push('This review recommended nothing.', '');
  for (const recommendation of review.recommendations) {
    body.push(`- ${ctx.improvementLink(recommendation.improvementId, recommendation.title)} (${mdText(recommendation.kind)}, ${mdText(recommendation.priority)})`);
  }
  if (review.recommendations.length > 0) body.push('');

  body.push('## Evidence', '');
  const blocks = [...(ctx.evidenceByIncident.get(incident.id)?.values() ?? [])].sort((a, b) => a.seq - b.seq);
  if (blocks.length === 0) body.push('No finding of this incident is quoted in the vault.', '');
  else body.push('Each finding below is quoted as the room admitted it. A lesson cites a finding by its block, for example the link that ends in `#^ev-5`.', '');
  for (const block of blocks) {
    const stated = dayTime(block.at) ? `, stated ${dayTime(block.at)}` : '';
    body.push(`> [!quote] Finding ${block.seq}${stated}${block.withdrawn ? ' (withdrawn later)' : ''}`);
    for (const paragraph of mdParagraphs(block.quote)) body.push(`> ${paragraph || 'The wording of this finding was not kept.'}`);
    // Obsidian's rule for a structured block (a quote, a callout, a list, a table): the block id
    // sits on a line of its own with a blank line before and after. Directly under the quote it
    // would be read as one more line of the quote.
    body.push('', `^ev-${block.seq}`, '');
  }

  return { path, content: page(properties, body), kind: 'incident', title, summary: incidentSummary(incident) };
}

// ── improvements ───────────────────────────────────────────────────────────

const STATUS_WORDS: Record<string, string> = { open: 'open', done: 'done', dismissed: 'dismissed' };

function safeHttpUrl(raw: string | null | undefined): string {
  const url = oneLine(raw);
  if (!/^https?:\/\//i.test(url)) return '';
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
}

export function improvementSummary(improvement: VaultImprovement): string {
  const lead = `${oneLine(improvement.kind) || 'improvement'}, ${oneLine(improvement.priority) || 'no priority'}, ${STATUS_WORDS[improvement.status] ?? oneLine(improvement.status)}.`;
  const lead1 = `${lead.charAt(0).toUpperCase()}${lead.slice(1)}`;
  const end = oneLine(improvement.endState);
  return end ? `${lead1} Done when: ${clip(end, SUMMARY_CHARS)}` : lead1;
}

export function renderImprovement(ctx: VaultContext, improvement: VaultImprovement): VaultFile {
  const path = ctx.improvementPath.get(improvement.id)!;
  const title = oneLine(improvement.title) || 'Untitled';
  const status = oneLine(improvement.status).toLowerCase() || 'open';
  const kind = oneLine(improvement.kind).toLowerCase();
  const priority = oneLine(improvement.priority).toLowerCase();
  const tracker = safeHttpUrl(improvement.linkUrl);
  const incident = ctx.incidentById.get(improvement.sourceIncidentId);
  const lesson = improvement.sourceLessonId ? ctx.lessonById.get(improvement.sourceLessonId) : undefined;

  const properties: Property[] = [
    ['type', 'improvement'],
    ['title', propText(title)],
    ['tags', [...(kind ? [`improvement/${tagPart(kind)}`] : ['improvement']), ...(priority ? [`priority/${tagPart(priority)}`] : []), `status/${tagPart(status)}`]],
    ['kind', propText(kind)],
    ['priority', propText(priority)],
    ['status', propText(status)],
    ['owner', propText(improvement.ownerName)],
    ['tracker', tracker],
    ['lesson', lesson ? ctx.lessonLink(lesson.id) : null],
    ['incidents', incident ? [ctx.wiki(ctx.incidentPath.get(incident.id)!, incident.displayId)] : []],
    ['created', day(improvement.createdAt)],
    ['updated', day(improvement.statusChangedAt)],
    ['landfall_id', ctx.includeIds ? improvement.id : null],
    ['landfall_url', ctx.pageUrl(improvement.id, path)],
  ];

  const body: string[] = [`# ${mdText(title)}`, ''];
  body.push(
    [
      kind ? `**Kind:** ${mdText(kind)}.` : '',
      priority ? `**Priority:** ${mdText(priority)}.` : '',
      `**Status:** ${mdText(status)}.`,
      oneLine(improvement.ownerName) ? `**Owner:** ${mdText(improvement.ownerName)}.` : '**Owner:** nobody yet.',
    ]
      .filter(Boolean)
      .join(' '),
    '',
  );
  if (tracker) body.push(`Tracked in the team's own tracker: [open the ticket](${tracker}).`, '');

  body.push('## Done when', '');
  if (oneLine(improvement.endState)) for (const paragraph of mdParagraphs(improvement.endState)) body.push(paragraph, '');
  else body.push('No end state was recorded for this improvement.', '');

  body.push('## Where it came from', '');
  body.push(`- Incident: ${ctx.incidentLink(improvement.sourceIncidentId, improvement.sourceIncidentDisplayId)}`);
  if (improvement.sourceLessonId || oneLine(improvement.sourceLessonTitle)) body.push(`- Lesson: ${ctx.lessonLink(improvement.sourceLessonId, improvement.sourceLessonTitle)}`);
  else body.push('- Lesson: none. The review recommended it without tying it to one lesson.');
  body.push('');

  body.push('## Status', '');
  const opened = day(improvement.createdAt) ? `Recommended on ${day(improvement.createdAt)}.` : 'Recommended on an unknown date.';
  const changed =
    day(improvement.statusChangedAt) && status !== 'open'
      ? ` Marked ${mdText(status)} on ${day(improvement.statusChangedAt)}${oneLine(improvement.statusChangedBy) ? ` by ${mdText(improvement.statusChangedBy)}` : ''}.`
      : '';
  body.push(`${opened}${changed}`, '', 'Landfall tracks this improvement. A person carries it out; Landfall never does.');

  return { path, content: page(properties, body), kind: 'improvement', title, summary: improvementSummary(improvement) };
}
