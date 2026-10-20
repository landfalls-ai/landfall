// vaultModel.test.ts: the rules of the Wiki view that a person can see, as
// pure functions (feature 20261002-second-brain-vault).
import type { VaultTreePage } from '../../../api';
import {
  blockAnchorId,
  buildWikiTree,
  createResolver,
  folderLabel,
  fragmentAnchorId,
  graphKind,
  headingAnchorId,
  homePath,
  incidentPageFor,
  lessonPageFor,
  moveActive,
  neighboursOf,
  pageAddress,
  pageForSeek,
  parsePageAddress,
  seekFromQuery,
  recentLessons,
  switcherResults,
  topFolder,
} from './vaultModel';
import { EMPTY_VAULT_TREE, P_CANARY, P_CHECKOUT, P_DB, P_DEPENDS, P_HEALTH, P_INC_41, P_INC_47, P_INDEX, P_OLD_CANARY, P_POOL, P_SKILL_QUERY, P_START, P_TYPES, VAULT_PAGES, VAULT_TREE } from './vault.fixtures';
import { CANARY, INC_41, INC_44, INC_47, NAT, OLD_CANARY, POOL } from '../learning.fixtures';

const titles = (pages: readonly VaultTreePage[]): string[] => pages.map((p) => p.title);

describe('the tree', () => {
  it('leads with Start here, index, log, health, AGENTS, in that order', () => {
    expect(titles(buildWikiTree(VAULT_PAGES).top)).toEqual(['Start here', 'index', 'log', 'health', 'AGENTS']);
  });

  it('lists the folders in reading order with their pages sorted by title', () => {
    const model = buildWikiTree(VAULT_PAGES);
    expect(model.folders.map((f) => `${f.label} ${f.pages.length}`)).toEqual([
      'Lessons 4',
      'Resources 2',
      'Incidents 2',
      'Improvements 2',
      'Notes 1',
      'Views 3',
      'Maps 1',
      'Skills 5',
      'Obsidian settings 1',
    ]);
    expect(titles(model.folders[2]!.pages)).toEqual(['ACME-41 Checkout 5xx after a config change', 'ACME-47 Checkout errors after a canary deploy']);
    expect(model.matches).toBe(VAULT_PAGES.length);
    expect(model.filtering).toBe(false);
  });

  it('a page is listed under the first segment of its path, however deep it sits', () => {
    expect(topFolder({ path: P_SKILL_QUERY, folder: 'skills/brain-query' })).toBe('skills');
    expect(topFolder({ path: P_TYPES, folder: '.obsidian' })).toBe('.obsidian');
    expect(topFolder({ path: P_START, folder: '' })).toBe('');
    expect(folderLabel('runbooks')).toBe('Runbooks');
  });

  it('the filter matches a title or a path and keeps only folders with a match', () => {
    const model = buildWikiTree(VAULT_PAGES, 'canary');
    expect(model.filtering).toBe(true);
    expect(model.top).toEqual([]);
    expect(model.folders.map((f) => `${f.label} ${f.pages.length} of ${f.total}`)).toEqual(['Lessons 2 of 4', 'Incidents 1 of 2', 'Improvements 1 of 2']);
    expect(model.matches).toBe(4);
    // A folder name is part of the path.
    expect(buildWikiTree(VAULT_PAGES, 'skills/').folders.map((f) => f.label)).toEqual(['Skills']);
    expect(buildWikiTree(VAULT_PAGES, 'no such thing').matches).toBe(0);
  });

  it('a brain that has learned nothing still has its start page, schema and skills, and shows where lessons will be', () => {
    const model = buildWikiTree(EMPTY_VAULT_TREE.pages);
    expect(titles(model.top)).toEqual(['Start here', 'index', 'log', 'health', 'AGENTS']);
    expect(model.folders.filter((f) => f.pages.length === 0).map((f) => f.label)).toEqual(['Lessons', 'Resources', 'Incidents', 'Improvements']);
    expect(model.folders.find((f) => f.label === 'Skills')?.pages.length).toBe(5);
    expect(homePath(EMPTY_VAULT_TREE.pages)).toBe(P_START);
  });

  it('opens at Start here, or at the first page when there is none', () => {
    expect(homePath(VAULT_PAGES)).toBe(P_START);
    expect(homePath(VAULT_PAGES.filter((p) => p.kind !== 'start'))).toBe(P_INDEX);
    expect(homePath([])).toBeNull();
  });
});

describe('addresses and anchors', () => {
  it('a page address carries a heading or a block after the first #', () => {
    expect(parsePageAddress(P_POOL)).toEqual({ path: P_POOL });
    expect(parsePageAddress(`${P_INC_41}#^ev-18`)).toEqual({ path: P_INC_41, fragment: '^ev-18' });
    expect(parsePageAddress(`${P_INC_41}#What was found`)).toEqual({ path: P_INC_41, fragment: 'What was found' });
    expect(parsePageAddress(`${P_INC_41}#`)).toEqual({ path: P_INC_41 });
    expect(parsePageAddress(undefined)).toEqual({ path: '' });
    expect(pageAddress(P_INC_41, '^ev-18')).toBe(`${P_INC_41}#^ev-18`);
    expect(pageAddress(P_INC_41)).toBe(P_INC_41);
  });

  it('anchors are built from a small alphabet, so an address cannot name anything else on the page', () => {
    expect(blockAnchorId('^ev-18')).toBe('wk-b-ev-18');
    expect(blockAnchorId('ev-18')).toBe('wk-b-ev-18');
    expect(blockAnchorId('^ev 18')).toBeNull();
    expect(blockAnchorId('^"><script>')).toBeNull();
    expect(headingAnchorId('Why incident memory believes this')).toBe('wk-h-why-incident-memory-believes-this');
    expect(headingAnchorId('  <b>"x"</b> ')).toBe('wk-h-b-x-b');
    expect(headingAnchorId('!!!')).toBe('wk-h-section');
    expect(fragmentAnchorId('^ev-18')).toBe('wk-b-ev-18');
    expect(fragmentAnchorId('Evidence')).toBe('wk-h-evidence');
    expect(fragmentAnchorId(undefined)).toBeNull();
  });
});

describe('resolving a wiki link', () => {
  const resolve = createResolver(VAULT_PAGES);

  it('finds a page by its path without the extension, with it, and whatever the case', () => {
    expect(resolve('resources/checkout-api')?.path).toBe(P_CHECKOUT);
    expect(resolve('resources/checkout-api.md')?.path).toBe(P_CHECKOUT);
    expect(resolve('Resources/Checkout-API')?.path).toBe(P_CHECKOUT);
    expect(resolve('views/Lessons.base')?.path).toBe('views/Lessons.base');
    expect(resolve('/index')?.path).toBe(P_INDEX);
  });

  it('finds a bare name by file name; a path that is not there is missing', () => {
    expect(resolve('health')?.path).toBe(P_HEALTH);
    expect(resolve('payments-db')?.path).toBe(P_DB);
    expect(resolve('lessons/payments-db')).toBeNull();
    expect(resolve('nothing')).toBeNull();
    expect(resolve('')).toBeNull();
  });
});

describe('neighbours of a page', () => {
  it('are its direct links both ways, grouped by kind and then by title', () => {
    const n = neighboursOf(VAULT_TREE, P_POOL);
    expect(n.map((x) => `${graphKind(x.page.kind)}:${x.direction}:${x.page.title}`)).toEqual([
      `lesson:out:${'checkout-api writes orders straight to payments-db'}`,
      `lesson:both:${CANARY.title}`,
      'resource:both:checkout-api',
      'incident:both:ACME-41 Checkout 5xx after a config change',
      'incident:both:ACME-47 Checkout errors after a canary deploy',
      'improvement:in:Refuse to start checkout-api with a pool size of zero',
      'other:in:index',
      'other:in:log',
    ]);
  });

  it('a link to a page the tree does not hold, or to the page itself, is no neighbour', () => {
    const tree = { pages: VAULT_PAGES, links: [{ from: P_POOL, to: 'lessons/gone.md' }, { from: P_POOL, to: P_POOL }] };
    expect(neighboursOf(tree, P_POOL)).toEqual([]);
  });
});

describe('the quick switcher', () => {
  it('with nothing typed offers Start here, index, health and the lessons the log changed most recently', () => {
    expect(titles(switcherResults(VAULT_TREE, ''))).toEqual([
      'Start here',
      'index',
      'health',
      POOL.title,
      CANARY.title,
      'The canary gate catches every bad deploy',
      'checkout-api writes orders straight to payments-db',
    ]);
    expect(recentLessons(VAULT_TREE, 2).map((p) => p.path)).toEqual([P_POOL, P_CANARY]);
  });

  it('falls back to lessons by title when the log links to none', () => {
    const tree = { pages: VAULT_PAGES, links: [] };
    expect(recentLessons(tree).map((p) => p.path)).toEqual([P_POOL, P_DEPENDS, P_OLD_CANARY, P_CANARY]);
  });

  it('filters by title and path: a title that starts with the query comes first', () => {
    expect(titles(switcherResults(VAULT_TREE, 'check')).slice(0, 2)).toEqual(['checkout-api', 'checkout-api writes orders straight to payments-db']);
    expect(titles(switcherResults(VAULT_TREE, 'canary gate'))).toEqual(['Make the canary gate read per-region error rates', 'The canary gate catches every bad deploy', CANARY.title]);
    expect(titles(switcherResults(VAULT_TREE, 'skills/'))).toHaveLength(5);
    expect(switcherResults(VAULT_TREE, 'zzz')).toEqual([]);
    expect(switcherResults(VAULT_TREE, 'a', 3)).toHaveLength(3);
  });

  it('arrow keys move through the rows and wrap', () => {
    expect(moveActive('ArrowDown', 0, 3)).toBe(1);
    expect(moveActive('ArrowDown', 2, 3)).toBe(0);
    expect(moveActive('ArrowUp', 0, 3)).toBe(2);
    expect(moveActive('Home', 2, 3)).toBe(0);
    expect(moveActive('End', 0, 3)).toBe(2);
    expect(moveActive('ArrowDown', 0, 0)).toBe(0);
    expect(moveActive('x', 5, 3)).toBe(2);
  });
});

describe('finding a page from another view', () => {
  it('a thought is found by the lesson row that carries its entry id', () => {
    expect(lessonPageFor(VAULT_PAGES, POOL.id)?.path).toBe(P_POOL);
    expect(lessonPageFor(VAULT_PAGES, OLD_CANARY.id)?.path).toBe(P_OLD_CANARY);
    // A thought the wiki has no page for, and nothing at all.
    expect(lessonPageFor(VAULT_PAGES, NAT.id)).toBeNull();
    expect(lessonPageFor(VAULT_PAGES, '')).toBeNull();
    expect(lessonPageFor(VAULT_PAGES, undefined)).toBeNull();
    // Never by its title: a title is not an address.
    expect(lessonPageFor(VAULT_PAGES, POOL.title)).toBeNull();
  });

  it('two lessons with the same title are told apart: each id opens its own page', () => {
    // The first lesson was retired, and a later incident taught one with the very same title.
    const retired: VaultTreePage = { path: 'lessons/Same words.md', title: 'Same words', kind: 'lesson', folder: 'lessons', summary: 'Retired. Old.', maturity: 'retired', status: 'retired', entryId: 'entry-old' };
    const learnedAgain: VaultTreePage = { path: 'lessons/Same words (2).md', title: 'Same words', kind: 'lesson', folder: 'lessons', summary: 'New.', maturity: 'seedling', status: 'active', entryId: 'entry-new' };
    for (const pages of [[retired, learnedAgain], [learnedAgain, retired]]) {
      expect(lessonPageFor(pages, 'entry-new')?.path).toBe('lessons/Same words (2).md');
      expect(lessonPageFor(pages, 'entry-old')?.path).toBe('lessons/Same words.md');
      expect(pageForSeek(pages, { kind: 'entry', id: 'entry-new' })?.status).toBe('active');
    }
  });

  it('an incident is found by the incident row that carries its id', () => {
    expect(incidentPageFor(VAULT_PAGES, INC_47.incidentId)?.path).toBe(P_INC_47);
    expect(incidentPageFor(VAULT_PAGES, INC_41.incidentId)?.path).toBe(P_INC_41);
    // An incident with no learning review has no page.
    expect(incidentPageFor(VAULT_PAGES, INC_44.incidentId)).toBeNull();
    expect(incidentPageFor(VAULT_PAGES, null)).toBeNull();
    // An entry id is not an incident id, and the other way round.
    expect(incidentPageFor(VAULT_PAGES, POOL.id)).toBeNull();
    expect(lessonPageFor(VAULT_PAGES, INC_47.incidentId)).toBeNull();
  });

  it('reads the request from the address: entry=, else incident=, else nothing', () => {
    const read = (query: Record<string, string>) => (key: string): string | undefined => query[key];
    expect(seekFromQuery(read({ entry: POOL.id }))).toEqual({ kind: 'entry', id: POOL.id });
    expect(seekFromQuery(read({ incident: ` ${INC_47.incidentId} ` }))).toEqual({ kind: 'incident', id: INC_47.incidentId });
    expect(seekFromQuery(read({ entry: POOL.id, incident: INC_47.incidentId }))).toEqual({ kind: 'entry', id: POOL.id });
    expect(seekFromQuery(read({}))).toBeNull();
    expect(seekFromQuery(read({ entry: '  ', find: POOL.title }))).toBeNull();
    expect(pageForSeek(VAULT_PAGES, { kind: 'incident', id: INC_47.incidentId })?.path).toBe(P_INC_47);
    expect(pageForSeek(VAULT_PAGES, { kind: 'entry', id: 'nope' })).toBeNull();
  });
});
