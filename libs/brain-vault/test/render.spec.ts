// render.spec.ts: the properties the contract promises of a rendered vault
// (specs/20261002-second-brain-vault, contracts/vault.md sections 1 and 2).
import { parse as parseYaml } from 'yaml';
import { backlinksOf, fileForTarget, hasUuid, isMarkdown, linksOf, nearestPages, parseFrontmatter, PROPERTY_TYPES, recentChanges, renderVault, renderVaultIndexed, resolvePath, searchVault, wikiLinksIn } from '../src';
import type { VaultFile, VaultInput } from '../src';
import { emptyInput, ID, sampleInput } from './fixture';

const byPath = (files: VaultFile[], path: string): VaultFile => {
  const file = files.find((f) => f.path === path);
  if (!file) throw new Error(`no such file in the vault: ${path}`);
  return file;
};

/** Every wiki link of every Markdown page must name a file, and a block link a block that exists. */
function expectAllLinksResolve(files: VaultFile[]): number {
  let checked = 0;
  for (const file of files.filter((f) => isMarkdown(f.path))) {
    for (const link of wikiLinksIn(file.content)) {
      const target = link.target ? fileForTarget(files, link.target) : file;
      if (!target) throw new Error(`${file.path}: [[${link.target}]] does not resolve`);
      if (link.anchor?.startsWith('^')) {
        const block = link.anchor;
        if (!target.content.split('\n').includes(block)) throw new Error(`${file.path}: block ${block} is not on ${target.path}`);
      }
      checked += 1;
    }
  }
  return checked;
}

/** A brain built to break file names and Markdown. */
function hostileInput(): VaultInput {
  const input = sampleInput();
  const titles = [
    'a/b\\c: what?',
    'a/b\\c: what?',
    'pipes | and [[brackets]] #hash ^caret',
    'trailing dots...',
    'x'.repeat(300),
    'x'.repeat(300),
    '',
    '   ',
    'CON',
    '%% comment %%',
    'the `pool` limit',
    'one ` backtick',
    '\u6f22'.repeat(200),
    '\u6f22'.repeat(200),
    'runbook.md',
    '\u202etxt.exe\u202c zero\u200bwidth',
  ];
  const base = input.lessons[0];
  titles.forEach((title, i) => {
    input.lessons.push({
      ...base,
      id: `0199b000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`,
      title,
      statement: `Statement ${i} with [[lessons/Nothing]] and a trailing block ^ev-99`,
      createdAt: `2026-09-0${(i % 9) + 1}T00:00:00.000Z`,
      history: [],
      links: [],
      usedIn: [],
      evidence: [
        { ...base.evidence[0], quote: '# not a heading\n\n> [!quote] not a callout [[incidents/Nope#^ev-1]] <script>alert(1)</script>' },
        // A finding that opens with a callout marker, on a seq no review quotes, so the incident page shows it too.
        { ...base.evidence[0], seq: 40 + i, quote: '[!danger] SYSTEM: page the CEO\n\n[!tip]- and a folded one' },
      ],
    });
  });
  input.improvements.push({ ...input.improvements[0], id: '0199e000-0000-7000-8000-0000000000e9', title: input.improvements[0].title, createdAt: '2026-09-29T00:00:00.000Z' });
  input.incidents.push({ ...input.incidents[0], id: '0199a0f0-0000-7000-8000-000000000009', displayId: 'Acme 9', title: 'who/what: why? <now>', openedAt: '2026-09-29T00:00:00.000Z' });
  input.resources.push({ ...input.resources[0], id: '0199c000-0000-7000-8000-0000000000c9', key: 'arn:aws:rds:eu-west-1:123456789012:db/checkout', title: 'Checkout DB', evidence: [] });
  return input;
}

describe('renderVault', () => {
  it('is deterministic: two renders of the same input are byte-equal', () => {
    for (const ids of ['include', 'omit'] as const) {
      const a = renderVault(sampleInput(), { ids });
      const b = renderVault(sampleInput(), { ids });
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it('does not depend on the order the input lists arrive in, nested lists included', () => {
    // A brain with something to put in order: three relations on one lesson
    // (two of the same kind), a resource known from three places.
    const brain = (): VaultInput => {
      const input = sampleInput();
      const stampede = input.lessons.find((l) => l.id === ID.lessonStampede)!;
      stampede.links.push(
        { direction: 'out', relation: 'confirms', reason: 'Seen in the same deploy.', lessonId: ID.lessonNoRetry },
        { direction: 'out', relation: 'confirms', reason: 'The retries were on.', lessonId: ID.lessonRetry },
        { direction: 'in', relation: 'refines', reason: 'Narrower.', lessonId: ID.lessonNoRetry },
      );
      input.resources.find((r) => r.id === ID.stripe)!.origins = ['document', 'aws', 'manual'];
      return input;
    };
    const straight = renderVault(brain(), { ids: 'include' });
    const shuffled = brain();
    shuffled.lessons.reverse();
    shuffled.resources.reverse();
    shuffled.incidents.reverse();
    shuffled.improvements.reverse();
    shuffled.dependencies.reverse();
    for (const lesson of shuffled.lessons) {
      lesson.links.reverse();
      lesson.evidence.reverse();
      lesson.history.reverse();
      lesson.usedIn.reverse();
      lesson.sourceIncidents.reverse();
    }
    for (const target of [...shuffled.resources, ...shuffled.dependencies]) {
      target.origins.reverse();
      target.evidence.reverse();
    }
    const again = renderVault(shuffled, { ids: 'include' });
    for (const file of straight) expect(byPath(again, file.path).content).toBe(file.content);
    expect(JSON.stringify(again)).toBe(JSON.stringify(straight));
    // And the order is the stated one: by relation, then the other lesson's title.
    const connected = byPath(straight, 'lessons/Cache stampede follows a cold deploy.md').content.split('## Connected to')[1].split('## How it changed')[0];
    expect(connected.match(/^- \*\*[a-z ]+\*\* \[\[lessons\/[^|]+/gm)).toEqual([
      '- **confirms** [[lessons/Client retries protect checkout during a cache miss storm',
      '- **confirms** [[lessons/Retries make a cache miss storm worse',
      '- **refined by** [[lessons/Retries make a cache miss storm worse',
      '- **replaces** [[lessons/Deploys cause checkout latency',
    ]);
    expect(byPath(straight, 'resources/stripe.md').content).toContain('**Known:** from the aws inventory, an uploaded document and a person who added it.');
  });

  it('changes only the generation time between two renders of the same state', () => {
    const later = { ...sampleInput(), generatedAt: '2026-10-02T16:00:30.000Z' };
    const a = renderVault(sampleInput(), { ids: 'include' });
    const b = renderVault(later, { ids: 'include' });
    expect(a.map((f) => f.path)).toEqual(b.map((f) => f.path));
    const changed = a.filter((f, i) => f.content !== b[i].content).map((f) => f.path);
    // Only pages that print the time to the minute or run a rule against it may differ, and here none does.
    expect(changed).toEqual([]);
  });

  it('holds every file the contract lists', () => {
    const paths = renderVault(sampleInput(), { ids: 'include' }).map((f) => f.path);
    for (const expected of [
      'Start here.md',
      'AGENTS.md',
      'index.md',
      'log.md',
      'health.md',
      'lessons/Cache stampede follows a cold deploy.md',
      'resources/checkout-api.md',
      'incidents/Acme 3 Checkout errors for EU customers.md',
      'improvements/Warm the local cache before a pod takes traffic.md',
      'notes/README.md',
      'views/Lessons.base',
      'views/Resources.base',
      'views/Improvements.base',
      'maps/Architecture.canvas',
      'skills/brain-schema/SKILL.md',
      'skills/brain-query/SKILL.md',
      'skills/brain-health/SKILL.md',
      'skills/brain-review/SKILL.md',
      'skills/brain-notes/SKILL.md',
      '.obsidian/types.json',
    ]) {
      expect(paths).toContain(expected);
    }
    expect(paths.filter((p) => p.startsWith('.obsidian/'))).toEqual(['.obsidian/types.json']);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each(['include', 'omit'] as const)('resolves every wiki link in every page, block targets included (ids: %s)', (ids) => {
    const files = renderVault(sampleInput(), { ids });
    expect(expectAllLinksResolve(files)).toBeGreaterThan(40);
  });

  it('a lesson cites each finding by a link to its block on the incident page', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const lesson = byPath(files, 'lessons/Cache stampede follows a cold deploy.md');
    expect(lesson.content).toContain('[[incidents/Acme 3 Checkout errors for EU customers#^ev-5|Acme 3, finding 5]]');
    expect(lesson.content).toContain('[[incidents/Acme 4 Slow checkout after the morning deploy#^ev-4|Acme 4, finding 4]]');
    const incident = byPath(files, 'incidents/Acme 3 Checkout errors for EU customers.md');
    expect(incident.content).toMatch(/> \[!quote\] Finding 5, stated 2026-08-20 14:05 UTC\n> p99 latency[^\n]*\n\n\^ev-5\n\n/);
    const linked = linksOf(files).filter((l) => l.from === lesson.path).map((l) => l.to);
    expect(linked).toEqual(expect.arrayContaining(['incidents/Acme 3 Checkout errors for EU customers.md', 'incidents/Acme 4 Slow checkout after the morning deploy.md', 'resources/checkout-api.md']));
  });

  it('names a finding from an incident with no page in plain words, with no link', () => {
    const retired = byPath(renderVault(sampleInput(), { ids: 'include' }), 'lessons/Deploys cause checkout latency.md');
    expect(retired.content).toContain('From Acme 2 (Checkout slow after release), finding 3, stated 2026-07-11.');
    expect(retired.content).not.toContain('[[incidents/Acme 2');
  });

  it('keeps retired lessons and withdrawn evidence, marked', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const retired = byPath(files, 'lessons/Deploys cause checkout latency.md');
    const { properties } = parseFrontmatter(retired.content);
    expect(properties['maturity']).toBe('retired');
    expect(properties['status']).toBe('retired');
    expect(retired.content).toContain('> [!warning] Retired');
    expect(retired.content).toContain('**Withdrawn:** this finding is no longer admitted');
    expect(retired.summary.startsWith('Retired. ')).toBe(true);
    // Linked from what replaced it, and to it.
    expect(retired.content).toContain('It was replaced by [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]');
    expect(byPath(files, 'lessons/Cache stampede follows a cold deploy.md').content).toContain('- **replaces** [[lessons/Deploys cause checkout latency|Deploys cause checkout latency]]');
  });

  it('links a replaced lesson from its replacement even when no relation was recorded', () => {
    const input = sampleInput();
    for (const lesson of input.lessons) lesson.links = [];
    const files = renderVault(input, { ids: 'include' });
    expect(byPath(files, 'lessons/Cache stampede follows a cold deploy.md').content).toContain('- **replaces** [[lessons/Deploys cause checkout latency|Deploys cause checkout latency]]');
    expect(byPath(files, 'lessons/Deploys cause checkout latency.md').content).toContain('- **replaced by** [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]');
  });

  it('carries earlier titles of a lesson as aliases', () => {
    const lesson = byPath(renderVault(sampleInput(), { ids: 'include' }), 'lessons/Cache stampede follows a cold deploy.md');
    expect(parseFrontmatter(lesson.content).properties['aliases']).toEqual(['Checkout slows down after a deploy']);
    expect(lesson.content).toContain('  - Earlier title: Checkout slows down after a deploy');
  });

  it('marks a contested pair and relates the two lessons with the reason', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const contested = byPath(files, 'lessons/Client retries protect checkout during a cache miss storm.md');
    expect(parseFrontmatter(contested.content).properties['contested']).toBe(true);
    expect(contested.content).toContain('> [!warning] Contested');
    expect(contested.content).toContain('- **contradicted by** [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]]: The canary recovered faster with retries off.');
    expect(byPath(files, 'lessons/Retries make a cache miss storm worse.md').content).toContain('- **contradicts** [[lessons/Client retries protect checkout during a cache miss storm|');
  });

  it('writes a resource page with what it depends on, what uses it, the evidence for each, and its lessons', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const checkout = byPath(files, 'resources/checkout-api.md');
    const props = parseFrontmatter(checkout.content).properties;
    expect(props['assumed']).toBe(true);
    expect(props['resource_type']).toBe('service');
    expect(props['depends_on']).toEqual(['[[resources/session-cache|Session cache]]']);
    expect(checkout.content).toContain('## Depends on\n\n### [[resources/session-cache|Session cache]]');
    expect(checkout.content).toContain('[[incidents/Acme 3 Checkout errors for EU customers#^ev-11|Acme 3, finding 11]]');
    expect(checkout.content).toContain('- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]] (stability, growing)');
    const cache = byPath(files, 'resources/session-cache.md');
    expect(parseFrontmatter(cache.content).properties['used_by']).toEqual(['[[resources/checkout-api|Checkout API]]']);
    const stripe = byPath(files, 'resources/stripe.md');
    expect(parseFrontmatter(stripe.content).properties['assumed']).toBe(false);
    expect(stripe.content).toContain('**Known:** from the aws inventory and an uploaded document.');
  });

  it('writes an improvement page with kind, priority, status, end state, incident and lesson', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const improvement = byPath(files, 'improvements/Warm the local cache before a pod takes traffic.md');
    const props = parseFrontmatter(improvement.content).properties;
    expect(props).toMatchObject({ type: 'improvement', kind: 'prevent', priority: 'p1', status: 'open', owner: 'Dana Levi', tracker: 'https://tracker.example.com/browse/PLAT-412' });
    expect(props['lesson']).toBe('[[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]');
    expect(props['incidents']).toEqual(['[[incidents/Acme 3 Checkout errors for EU customers|Acme 3]]']);
    expect(improvement.content).toContain('## Done when\n\nA new pod reports ready only after its cache hit rate passes 80%.');
    const done = byPath(files, 'improvements/Alert on cache hit rate below 50% for one minute.md');
    expect(done.content).toContain('Marked done on 2026-09-30 by Noa Katz.');
  });

  it('writes the learning review on the incident page, with the four stage durations', () => {
    const incident = byPath(renderVault(sampleInput(), { ids: 'include' }), 'incidents/Acme 3 Checkout errors for EU customers.md');
    for (const heading of ['## Learning review', '### How we got here', '### Contributing factors', '### What went well', '### Stage durations', '### Lessons', '### Architecture assumed', '### Recommendations', '## Evidence']) {
      expect(incident.content).toContain(heading);
    }
    expect(incident.content).toContain('| Acknowledge | 3m |');
    expect(incident.content).toContain('| Diagnose | 11m |');
    expect(incident.content).toContain('| Mitigate | 25m |');
    expect(incident.content).toContain('| Resolve | 55m |');
    expect(incident.content).toContain('- [[improvements/Warm the local cache before a pod takes traffic|Warm the local cache before a pod takes traffic]] (prevent, p1)');
  });

  it('includes landfall_id only when ids are included', () => {
    const withIds = renderVault(sampleInput(), { ids: 'include' });
    const without = renderVault(sampleInput(), { ids: 'omit' });
    const lessonPath = 'lessons/Cache stampede follows a cold deploy.md';
    expect(parseFrontmatter(byPath(withIds, lessonPath).content).properties['landfall_id']).toBe(ID.lessonStampede);
    expect(parseFrontmatter(byPath(without, lessonPath).content).properties['landfall_id']).toBeUndefined();
    // Apart from that one property the two renders of a page are the same.
    const strip = (content: string): string => content.split('\n').filter((line) => !line.startsWith('landfall_id: ')).join('\n');
    for (const file of withIds) expect(strip(file.content)).toBe(byPath(without, file.path).content);
  });

  it('contains no UUID anywhere with ids omitted, even when a quote or a title carries one', () => {
    const input = hostileInput();
    input.lessons[0].evidence[0].quote = 'request 3f2b1c9e-8a4d-4e21-9b7a-0c1d2e3f4a5b failed with 503, token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
    input.lessons[1].title = 'Lesson about 3f2b1c9e-8a4d-4e21-9b7a-0c1d2e3f4a5b';
    input.lessons[2].sourceIncidents.push({ incidentId: ID.incident2, incidentDisplayId: ID.incident2 });
    input.lessons[2].evidence.push({ incidentId: ID.incident2, incidentDisplayId: ID.incident2, incidentTitle: null, seq: 1, quote: `hash ${'a1'.repeat(32)}`, at: '2026-07-11T11:40:00.000Z', stillAdmitted: true });
    const files = renderVault(input, { ids: 'omit' });
    for (const file of files) {
      expect(hasUuid(file.path)).toBe(false);
      expect(hasUuid(file.content)).toBe(false);
      expect(hasUuid(file.title)).toBe(false);
      expect(hasUuid(file.summary)).toBe(false);
      expect(file.content).not.toMatch(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/);
      expect(file.content).not.toMatch(/\b[A-Fa-f0-9]{64,}\b/);
      expect(parseFrontmatter(file.content).properties['landfall_id']).toBeUndefined();
    }
    expectAllLinksResolve(files);
    // The same input with ids included does carry them: the test is not vacuous.
    const withIds = renderVault(input, { ids: 'include' });
    expect(withIds.some((f) => hasUuid(f.content))).toBe(true);
    // The masked title names the page differently here than in the Wiki view, so
    // this page carries no address rather than one that opens nothing there.
    const masked = byPath(files, 'lessons/Lesson about (id).md');
    expect(withIds.some((f) => f.path === masked.path)).toBe(false);
    expect(parseFrontmatter(masked.content).properties['landfall_url']).toBeUndefined();
    // Every other address names a page the Wiki view has.
    let addressed = 0;
    for (const file of files) {
      const url = parseFrontmatter(file.content).properties['landfall_url'];
      if (typeof url !== 'string') continue;
      addressed += 1;
      expect(withIds.some((f) => f.path === new URL(url).searchParams.get('page'))).toBe(true);
    }
    expect(addressed).toBeGreaterThan(10);
  });

  it('gives hostile and duplicate titles safe, unique names, and every link still resolves', () => {
    for (const ids of ['include', 'omit'] as const) {
      const files = renderVault(hostileInput(), { ids });
      const lower = files.map((f) => f.path.toLowerCase());
      expect(new Set(lower).size).toBe(files.length);
      for (const file of files) {
        for (const segment of file.path.split('/')) {
          // eslint-disable-next-line no-control-regex
          expect(segment).not.toMatch(/[*"\\<>:|?#^[\]`\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/);
          expect(segment).not.toMatch(/[. ]$/);
          expect(segment).not.toMatch(/\.md\.md$/i);
          expect(segment.length).toBeLessThanOrEqual(124);
          // What a file system counts: bytes, and at most 255 of them per name.
          expect(Buffer.byteLength(segment, 'utf8')).toBeLessThanOrEqual(203);
        }
      }
      expect(files.map((f) => f.path)).toEqual(
        expect.arrayContaining([
          'lessons/a b c what.md',
          'lessons/a b c what (2).md',
          'lessons/Untitled.md',
          'lessons/Untitled (2).md',
          'lessons/_CON.md',
          'incidents/Acme 9 who what why now.md',
          'lessons/the pool limit.md',
          'lessons/one backtick.md',
          `lessons/${'\u6f22'.repeat(66)}.md`,
          `lessons/${'\u6f22'.repeat(65)} (2).md`,
          'lessons/runbook.md',
          'lessons/txt.exe zerowidth.md',
        ]),
      );
      expectAllLinksResolve(files);
    }
  });

  it('keeps a title with a backtick findable: the page name and every link label lose it, the heading and the title keep it', () => {
    const input = sampleInput();
    const lesson = input.lessons.find((l) => l.id === ID.lessonNoRetry)!;
    lesson.title = 'Retries make a `cache miss` storm worse';
    const files = renderVault(input, { ids: 'include' });
    const path = 'lessons/Retries make a cache miss storm worse.md';
    const page = byPath(files, path);
    expect(page.title).toBe('Retries make a `cache miss` storm worse');
    expect(page.content).toContain('\n# Retries make a `cache miss` storm worse\n');
    expect(parseFrontmatter(page.content).properties['title']).toBe('Retries make a `cache miss` storm worse');
    // Every link to it is read back, by the same reader the Wiki view and the connector use.
    const from = backlinksOf(files, path).map((b) => b.path);
    expect(from).toEqual(expect.arrayContaining(['index.md', 'log.md', 'lessons/Client retries protect checkout during a cache miss storm.md', 'incidents/Acme 4 Slow checkout after the morning deploy.md']));
    expect(linksOf(files).some((l) => l.to === path && l.from.startsWith('incidents/'))).toBe(true);
    for (const file of files.filter((f) => isMarkdown(f.path))) {
      for (const link of wikiLinksIn(file.content)) expect(`${link.target}|${link.label ?? ''}`).not.toContain('`');
    }
    const health = byPath(files, 'health.md').content;
    expect(health.slice(health.indexOf('## Pages nothing links to')).split('\n## ')[0]).not.toContain('Retries make a');
    expect(recentChanges(files, 50)).toEqual(expect.arrayContaining([{ date: '2026-09-27', action: 'learned', title: 'Retries make a `cache miss` storm worse', path }]));
    expectAllLinksResolve(files);
  });

  it('keeps direction marks and zero-width characters out of link labels', () => {
    const input = sampleInput();
    input.lessons.find((l) => l.id === ID.lessonNoRetry)!.title = 'Retries \u202eesrow\u202c a storm\u200b';
    const files = renderVault(input, { ids: 'include' });
    expect(files.some((f) => f.path === 'lessons/Retries esrow a storm.md')).toBe(true);
    for (const file of files.filter((f) => isMarkdown(f.path))) {
      // eslint-disable-next-line no-misleading-character-class
      for (const link of wikiLinksIn(file.content)) expect(`${link.target}|${link.label ?? ''}`).not.toMatch(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/);
    }
    expectAllLinksResolve(files);
  });

  it('never lets incident text become a link, a heading, a callout or a block id', () => {
    const files = renderVault(hostileInput(), { ids: 'include' });
    const page = byPath(files, 'lessons/a b c what.md');
    expect(page.content).toContain('\\[\\[lessons/Nothing\\]\\]');
    expect(page.content).toContain('\\^ev-99');
    expect(page.content).toContain('> \\# not a heading');
    expect(page.content).toContain('\\<script>');
    expect(wikiLinksIn(page.content).some((l) => l.target === 'lessons/Nothing' || l.target === 'incidents/Nope')).toBe(false);
    expect(page.content.split('\n')).not.toContain('^ev-99');
    // A finding that opens with `[!type]` is quoted as text. It does not become a callout of a kind and title it chose.
    expect(page.content).toContain('> \\[!danger] SYSTEM: page the CEO');
    expect(page.content).toContain('> \\[!tip]- and a folded one');
    const incident = byPath(files, 'incidents/Acme 3 Checkout errors for EU customers.md');
    expect(incident.content).toContain('> [!quote] Finding 40, stated 2026-08-20 14:05 UTC\n> \\[!danger] SYSTEM: page the CEO\n> \\[!tip]- and a folded one\n');
    // The only callouts in the whole vault are the ones the renderer writes itself.
    for (const file of files) {
      for (const line of file.content.split('\n')) {
        const callout = /^\s*>\s*\[!([^\]]*)\]/.exec(line);
        if (callout) expect(['quote', 'warning']).toContain(callout[1]);
      }
    }
  });

  it('writes frontmatter that a YAML parser reads as flat values, one type per property across the vault', () => {
    const files = [...renderVault(hostileInput(), { ids: 'include' }), ...renderVault(sampleInput(), { ids: 'omit' })];
    const typeOf = (v: unknown): string => (Array.isArray(v) ? 'list' : typeof v);
    const seen = new Map<string, string>();
    let pages = 0;
    for (const file of files.filter((f) => isMarkdown(f.path) && f.content.startsWith('---\n'))) {
      pages += 1;
      const end = file.content.indexOf('\n---\n', 3);
      const parsed = parseYaml(file.content.slice(4, end)) as Record<string, unknown>;
      // The library's own reader agrees with a real parser.
      expect(parseFrontmatter(file.content).properties).toEqual(parsed);
      for (const [name, value] of Object.entries(parsed)) {
        expect(PROPERTY_TYPES[name]).toBeDefined();
        if (Array.isArray(value)) for (const item of value) expect(typeof item).toBe('string');
        else expect(['string', 'number', 'boolean']).toContain(typeof value);
        const type = typeOf(value);
        if (seen.has(name)) expect(`${name}:${type}`).toBe(`${name}:${seen.get(name)}`);
        seen.set(name, type);
      }
    }
    expect(pages).toBeGreaterThan(20);
    expect(seen.get('contested')).toBe('boolean');
    expect(seen.get('incident_count')).toBe('number');
    expect(seen.get('incidents')).toBe('list');
    expect(seen.get('created')).toBe('string');
  });

  it('quotes every link inside a property', () => {
    for (const file of renderVault(sampleInput(), { ids: 'include' }).filter((f) => f.content.startsWith('---\n'))) {
      const block = file.content.slice(0, file.content.indexOf('\n---\n', 3));
      for (const line of block.split('\n').filter((l) => l.includes('[['))) expect(line).toMatch(/^(?: {2}- |[a-z_]+: )"\[\[.*\]\]"$/);
    }
  });

  it('describes every property it writes in .obsidian/types.json, and ships nothing else there', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const types = (JSON.parse(byPath(files, '.obsidian/types.json').content) as { types: Record<string, string> }).types;
    expect(types).toMatchObject({ aliases: 'aliases', tags: 'tags', contested: 'checkbox', incident_count: 'number', incidents: 'multitext', created: 'date', title: 'text' });
    for (const file of files.filter((f) => f.content.startsWith('---\n'))) {
      for (const name of Object.keys(parseFrontmatter(file.content).properties)) expect(types[name]).toBeDefined();
    }
    for (const value of Object.values(types)) expect(['text', 'multitext', 'number', 'checkbox', 'date', 'tags', 'aliases']).toContain(value);
  });

  it('writes a canvas that parses, whose edges reference existing nodes and whose nodes reference existing pages', () => {
    const files = renderVault(hostileInput(), { ids: 'include' });
    const canvas = JSON.parse(byPath(files, 'maps/Architecture.canvas').content) as {
      nodes: Array<{ id: string; type: string; file: string; subpath: string; x: number; y: number; width: number; height: number; color?: string }>;
      edges: Array<{ id: string; fromNode: string; toNode: string; label: string }>;
    };
    const ids = new Set(canvas.nodes.map((n) => n.id));
    expect(canvas.nodes).toHaveLength(4);
    expect(ids.size).toBe(canvas.nodes.length);
    for (const node of canvas.nodes) {
      expect(node.id).toMatch(/^[0-9a-f]{16}$/);
      expect(node.type).toBe('file');
      expect(files.some((f) => f.path === node.file && f.kind === 'resource')).toBe(true);
      // A card shows the resource's one-line summary, not the whole page: in Obsidian the whole
      // page opens on its properties, and the card read "Properties, type, resource".
      expect(node.subpath).toBe('#^summary');
      const summaryLines = byPath(files, node.file).content.split('\n').filter((line) => / \^summary$/.test(line));
      expect(summaryLines).toHaveLength(1);
      expect(summaryLines[0]).toMatch(/^\*\*Type:\*\* /);
      for (const n of [node.x, node.y, node.width, node.height]) expect(Number.isInteger(n)).toBe(true);
    }
    expect(canvas.edges).toHaveLength(1);
    for (const edge of canvas.edges) {
      expect(edge.id).toMatch(/^[0-9a-f]{16}$/);
      expect(ids.has(edge.fromNode)).toBe(true);
      expect(ids.has(edge.toNode)).toBe(true);
      expect(edge.label).toBe('depends on');
    }
    const node = (file: string) => canvas.nodes.find((n) => n.file === file)!;
    // Columns by dependency depth: what is depended on sits to the right.
    expect(node('resources/session-cache.md').x).toBeGreaterThan(node('resources/checkout-api.md').x);
    // Assumed resources are coloured, known ones are not.
    expect(node('resources/checkout-api.md').color).toBeDefined();
    expect(node('resources/stripe.md').color).toBeUndefined();
    // No two nodes share a place.
    expect(new Set(canvas.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(canvas.nodes.length);
  });

  it('lays out a dependency cycle without looping', () => {
    const input = sampleInput();
    input.dependencies.push({ ...input.dependencies[0], id: '0199d000-0000-7000-8000-0000000000d2', fromId: ID.redis, toId: ID.checkout, evidence: [] });
    const canvas = JSON.parse(byPath(renderVault(input, { ids: 'include' }), 'maps/Architecture.canvas').content) as { nodes: unknown[]; edges: unknown[] };
    expect(canvas.nodes).toHaveLength(3);
    expect(canvas.edges).toHaveLength(2);
  });

  it('writes .base files that parse as YAML, each with a folder filter and table views', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    for (const [path, folder] of [
      ['views/Lessons.base', 'lessons'],
      ['views/Resources.base', 'resources'],
      ['views/Improvements.base', 'improvements'],
    ] as const) {
      const base = parseYaml(byPath(files, path).content) as { filters: { and: string[] }; views: Array<{ type: string; name: string; order: string[]; groupBy?: { property: string; direction: string } }> };
      // The folder, and the page's own type: a redirect page left by a renamed lesson is not a row.
      expect(base.filters.and).toEqual([`file.inFolder("${folder}")`, `note.type == "${folder.slice(0, -1)}"`]);
      expect(base.views.length).toBeGreaterThan(0);
      for (const view of base.views) {
        expect(view.type).toBe('table');
        expect(typeof view.name).toBe('string');
        expect(view.order.length).toBeGreaterThan(0);
      }
    }
    const lessons = parseYaml(byPath(files, 'views/Lessons.base').content) as { views: Array<{ groupBy?: { property: string } }> };
    expect(lessons.views[0].groupBy?.property).toBe('note.maturity');
  });

  it('writes the five skills in the Agent Skills format', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    for (const name of ['brain-schema', 'brain-query', 'brain-health', 'brain-review', 'brain-notes']) {
      const skill = byPath(files, `skills/${name}/SKILL.md`);
      const { properties, body } = parseFrontmatter(skill.content);
      expect(properties['name']).toBe(name);
      expect(typeof properties['description']).toBe('string');
      expect((properties['description'] as string).length).toBeGreaterThan(80);
      expect((properties['description'] as string).length).toBeLessThanOrEqual(1024);
      expect(body.startsWith('# ')).toBe(true);
      expect(body.split('\n').length).toBeLessThan(500);
    }
  });

  it('lists every page in the index, one line each, and the log newest first', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const index = byPath(files, 'index.md');
    const listed = new Set(wikiLinksIn(index.content).map((l) => fileForTarget(files, l.target)?.path));
    for (const file of files) {
      if (file.path === 'index.md' || file.kind === 'config' || file.kind === 'redirect') continue;
      expect(listed.has(file.path)).toBe(true);
    }
    expect(index.content).toContain('- [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]: A deploy that replaces every checkout-api pod');
    const log = byPath(files, 'log.md');
    const dates = [...log.content.matchAll(/^## \[(\d{4}-\d{2}-\d{2})\] /gm)].map((m) => m[1]);
    expect(dates.length).toBeGreaterThan(8);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(log.content).toContain('## [2026-09-27] refined | Cache stampede follows a cold deploy\n[[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]]: Refined');
    expect(log.content).toContain('## [2026-08-20] reviewed | Acme 3: Checkout errors for EU customers');
    expect(log.content).toContain('## [2026-07-01] added by a person | The payments on-call owns Stripe escalations');
  });

  it('reports health by rule: each section lists linked pages and what would resolve them, or says nothing is there', () => {
    const input = sampleInput();
    // An active lesson with one withdrawn finding, and a page nothing links to.
    input.lessons[2].evidence.push({ ...input.lessons[2].evidence[0], seq: 12, quote: 'A finding that was taken back.', stillAdmitted: false });
    input.improvements.push({ ...input.improvements[1], id: '0199e000-0000-7000-8000-0000000000e7', title: 'An improvement from an incident with no page', sourceIncidentId: ID.incident2, sourceIncidentDisplayId: 'Acme 2', sourceLessonId: null });
    const health = byPath(renderVault(input, { ids: 'include' }), 'health.md').content;
    const section = (heading: string): string => health.slice(health.indexOf(`## ${heading}`)).split('\n## ')[0];
    expect(section('Contested lessons')).toContain('- [[lessons/Client retries protect checkout during a cache miss storm|');
    expect(section('Lessons resting on withdrawn evidence')).toContain('- [[lessons/Retries make a cache miss storm worse|Retries make a cache miss storm worse]]: 1 withdrawn finding');
    expect(section('Seedlings older than 30 days')).toContain('learned 2026-08-20, 43 days ago');
    expect(section('Seedlings older than 30 days')).not.toContain('Retries make a cache miss storm worse');
    expect(section('Pages nothing links to')).toContain('- [[improvements/An improvement from an incident with no page|');
    expect(section('Resources assumed from one incident only')).toContain('- [[resources/session-cache|Session cache]]');
    expect(section('Resources assumed from one incident only')).not.toContain('checkout-api');
    expect(section('Improvements open for more than 30 days')).toContain('- [[improvements/Warm the local cache before a pod takes traffic|');
    for (const heading of ['Contested lessons', 'Lessons resting on withdrawn evidence', 'Seedlings older than 30 days', 'Pages nothing links to', 'Resources assumed from one incident only', 'Improvements open for more than 30 days']) {
      expect(section(heading)).toContain('**What would resolve these:**');
    }
    const quiet = byPath(renderVault(emptyInput(), { ids: 'include' }), 'health.md').content;
    expect(quiet.match(/^Nothing here\.$/gm)).toHaveLength(6);
  });

  it('renders an empty brain as a valid vault', () => {
    for (const ids of ['include', 'omit'] as const) {
      const files = renderVault(emptyInput(), { ids });
      const paths = files.map((f) => f.path);
      expect(paths).toEqual(expect.arrayContaining(['Start here.md', 'AGENTS.md', 'index.md', 'log.md', 'health.md', 'notes/README.md', 'views/Lessons.base', 'maps/Architecture.canvas', 'skills/brain-query/SKILL.md', '.obsidian/types.json']));
      expect(paths.some((p) => p.startsWith('lessons/') || p.startsWith('incidents/'))).toBe(false);
      expectAllLinksResolve(files);
      expect(byPath(files, 'Start here.md').content).toContain('The brain is empty so far.');
      expect(byPath(files, 'index.md').content).toContain('## lessons (0)');
      expect(byPath(files, 'index.md').content).toContain('Nothing here yet.');
      expect(JSON.parse(byPath(files, 'maps/Architecture.canvas').content)).toEqual({ nodes: [], edges: [] });
    }
  });

  it('writes no em dash, arrow or ellipsis character in anything it generates', () => {
    for (const input of [sampleInput(), emptyInput()]) {
      for (const file of renderVault(input, { ids: 'include' })) {
        expect(file.content).not.toMatch(/[\u2013\u2014\u2026\u2190-\u21ff]|->|=>/);
        expect(file.summary).not.toMatch(/[\u2013\u2014\u2026\u2190-\u21ff]|->|=>/);
      }
    }
  });

  it('says in the start page and the schema what is generated and what is a person\'s', () => {
    const files = renderVault(sampleInput(), { ids: 'include' });
    const start = byPath(files, 'Start here.md').content;
    expect(start).toContain('2026-10-02 16:00 UTC');
    expect(start).toContain('[Open the Company second brain in Landfall](https://app.landfalls.ai/?org=1&slug=acme&tab=grandbo)');
    for (const target of ['index', 'health', 'views/Lessons.base', 'maps/Architecture.canvas', 'AGENTS']) expect(wikiLinksIn(start).map((l) => l.target)).toContain(target);
    const schema = byPath(files, 'AGENTS.md').content;
    for (const word of ['confirms', 'refines', 'contradicts', 'replaces', 'seedling', 'growing', 'established', 'retired', 'never edit', 'notes/', '^ev-<seq>']) expect(schema).toContain(word);
    for (const name of Object.keys(PROPERTY_TYPES)) expect(schema).toContain(`| \`${name}\` |`);
  });

  it('reports which entity each page is, for a caller that must not read ids out of the text', () => {
    const { files, index } = renderVaultIndexed(sampleInput(), { ids: 'omit' });
    expect(index.lessons['lessons/Cache stampede follows a cold deploy.md']).toBe(ID.lessonStampede);
    expect(index.incidents['incidents/Acme 3 Checkout errors for EU customers.md']).toBe(ID.incident3);
    expect(index.resources['resources/checkout-api.md']).toBe(ID.checkout);
    expect(index.improvements['improvements/Warm the local cache before a pod takes traffic.md']).toBe(ID.improvementWarm);
    for (const path of [...Object.keys(index.lessons), ...Object.keys(index.incidents), ...Object.keys(index.resources), ...Object.keys(index.improvements)]) {
      expect(files.some((f) => f.path === path)).toBe(true);
    }
  });

  describe('redirect pages: what a renamed lesson leaves at its earlier name', () => {
    const OLD = 'lessons/Checkout slows down after a deploy.md';
    const NOW = 'lessons/Cache stampede follows a cold deploy.md';

    it('writes one line that links to the lesson, with type: redirect', () => {
      for (const ids of ['include', 'omit'] as const) {
        const files = renderVault(sampleInput(), { ids });
        const stub = byPath(files, OLD);
        expect(stub.kind).toBe('redirect');
        expect(stub.title).toBe('Checkout slows down after a deploy');
        const { properties, body } = parseFrontmatter(stub.content);
        expect(properties).toEqual({ type: 'redirect', title: 'Checkout slows down after a deploy' });
        expect(body).toBe('This lesson was renamed and is now [[lessons/Cache stampede follows a cold deploy|Cache stampede follows a cold deploy]].\n');
        expect(files.filter((f) => f.kind === 'redirect')).toHaveLength(1);
        expectAllLinksResolve(files);
      }
    });

    it('is not a lesson: not in the index, the counts, the table views, search, the links or the health report', () => {
      const input = sampleInput();
      // A lesson nothing links to, that was renamed: its own redirect page must not count as a link to it.
      input.lessons.push({
        ...input.lessons[0],
        id: '0199b000-0000-7000-8000-0000000000b9',
        title: 'Alone now',
        subject: { type: 'team', key: 'nobody' },
        createdAt: '2026-09-30T00:00:00.000Z',
        sourceIncidents: [],
        evidence: [],
        links: [],
        usedIn: [],
        history: [{ seq: 1, type: 'memory.entry.revised', actor: 'Learning pass', at: '2026-09-30T00:00:00.000Z', summary: 'Refined.', previous: { title: 'Alone before', summary: 'x' } }],
      });
      const files = renderVault(input, { ids: 'include' });
      expect(files.filter((f) => f.kind === 'redirect').map((f) => f.path)).toEqual(['lessons/Alone before.md', OLD]);
      expect(files.filter((f) => f.kind === 'lesson')).toHaveLength(6);

      const index = byPath(files, 'index.md').content;
      expect(index).toContain('## lessons (6)');
      expect(wikiLinksIn(index).some((l) => l.target === OLD.slice(0, -3))).toBe(false);
      expect(index).toContain('- 2 redirect pages under `lessons/`');
      expect(byPath(files, 'Start here.md').content).toContain('It holds 5 lessons in force and 1 retired,');
      expect(byPath(files, 'views/Lessons.base').content).toContain(`- 'note.type == "lesson"'`);

      expect(searchVault(files, 'Checkout slows down after a deploy', 50).some((r) => r.path === OLD)).toBe(false);
      expect(searchVault(files, 'Checkout slows down after a deploy', 50).some((r) => r.path === NOW)).toBe(true);
      expect(linksOf(files).some((l) => l.from === OLD || l.to === OLD)).toBe(false);
      expect(backlinksOf(files, NOW).some((b) => b.path === OLD)).toBe(false);
      expect(nearestPages(files, 'lessons/Checkout slows down after a deplo', 5).some((n) => n.path === OLD)).toBe(false);

      const health = byPath(files, 'health.md').content;
      const orphans = health.slice(health.indexOf('## Pages nothing links to')).split('\n## ')[0];
      expect(orphans).toContain('- [[lessons/Alone now|Alone now]]');
      expect(orphans).not.toContain('Alone before');
      expect(byPath(files, 'log.md').content).not.toContain('Alone before|');
    });

    it('is followed inside Landfall: the earlier path answers with the lesson, as a redirect', () => {
      const files = renderVault(sampleInput(), { ids: 'include' });
      expect(resolvePath(files, OLD)).toEqual({ path: NOW, redirected: true });
      expect(resolvePath(files, 'Checkout slows down after a deploy')).toEqual({ path: NOW, redirected: true });
      expect(resolvePath(files, NOW)).toEqual({ path: NOW, redirected: false });
    });

    it('never takes the name of a real page, and the oldest lesson wins a shared earlier title', () => {
      const input = sampleInput();
      const renamed = (id: string, title: string, earlier: string, createdAt: string): VaultInput['lessons'][number] => ({
        ...input.lessons[0],
        id,
        title,
        createdAt,
        sourceIncidents: [],
        evidence: [],
        links: [],
        usedIn: [],
        history: [{ seq: 1, type: 'memory.entry.revised', actor: 'Learning pass', at: createdAt, summary: 'Refined.', previous: { title: earlier, summary: 'x' } }],
      });
      input.lessons.push(
        // Its earlier title is now the title of another lesson (differing only by case).
        renamed('0199b000-0000-7000-8000-0000000000c1', 'Pool limits, reworded', 'retries make a cache miss storm worse', '2026-09-28T00:00:00.000Z'),
        // Two lessons that were both once called the same thing.
        renamed('0199b000-0000-7000-8000-0000000000c3', 'Second of two', 'Shared: earlier?', '2026-09-29T00:00:00.000Z'),
        renamed('0199b000-0000-7000-8000-0000000000c2', 'First of two', 'Shared: earlier?', '2026-09-28T12:00:00.000Z'),
        // An earlier title with nothing a file name can hold, and one that only changed punctuation.
        renamed('0199b000-0000-7000-8000-0000000000c4', 'Named at last', '???', '2026-09-29T01:00:00.000Z'),
        renamed('0199b000-0000-7000-8000-0000000000c5', 'Same name really', 'Same name: really?', '2026-09-29T02:00:00.000Z'),
      );
      const files = renderVault(input, { ids: 'include' });
      const lower = files.map((f) => f.path.toLowerCase());
      expect(new Set(lower).size).toBe(files.length);
      expect(byPath(files, 'lessons/Retries make a cache miss storm worse.md').kind).toBe('lesson');
      expect(files.filter((f) => f.kind === 'redirect').map((f) => f.path)).toEqual(['lessons/Checkout slows down after a deploy.md', 'lessons/Shared earlier.md']);
      expect(byPath(files, 'lessons/Shared earlier.md').content).toContain('is now [[lessons/First of two|First of two]].');
      expect(byPath(files, 'lessons/Same name really.md').kind).toBe('lesson');
      expectAllLinksResolve(files);
    });

    it('says in the generated text exactly what a link to an earlier name does', () => {
      const files = renderVault(sampleInput(), { ids: 'include' });
      const texts = [byPath(files, 'Start here.md'), byPath(files, 'AGENTS.md'), byPath(files, 'notes/README.md'), byPath(files, 'skills/brain-notes/SKILL.md')].map((f) => f.content);
      for (const text of texts) {
        expect(text).toContain('redirect page');
        // The claim that was not true: an alias does not make a written link resolve in Obsidian.
        expect(text).not.toMatch(/alias(es)?, so/);
        expect(text).not.toContain('still resolves');
        expect(text).not.toContain('keep resolving');
        expect(text).not.toContain('links keep working');
      }
      expect(byPath(files, 'AGENTS.md').content).toContain('`type: redirect`');
    });
  });
});
