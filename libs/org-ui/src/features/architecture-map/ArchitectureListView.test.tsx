// ArchitectureListView.test.tsx — the List view of the one Architecture page (specs/20261018-ui-overhaul,
// T075). The filters are pure; the rest is string-rendered.
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchitectureListView, STALE_AFTER_DAYS, filterElements, filterRelationships } from './ArchitectureListView';
import { ELEMENTS, RELATIONSHIPS } from './architecture.fixtures';

const none = { types: new Set<never>(), query: '' };
const byId = new Map(ELEMENTS.map((e) => [e.id, e]));
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const list = (filters = none): string =>
  renderToStaticMarkup(<ArchitectureListView elements={ELEMENTS} relationships={RELATIONSHIPS} filters={filters} onSelect={() => undefined} />);

describe('list filters', () => {
  it('keeps everything with no filter', () => {
    expect(filterElements(ELEMENTS, none)).toHaveLength(ELEMENTS.length);
    expect(filterRelationships(RELATIONSHIPS, byId, none)).toHaveLength(RELATIONSHIPS.length);
  });

  it('finds by title, key or summary, ignoring case', () => {
    expect(filterElements(ELEMENTS, { ...none, query: 'STOREFRONT' }).map((e) => e.id)).toEqual(['el-web']);
    expect(filterElements(ELEMENTS, { ...none, query: 'payments-db' }).map((e) => e.id)).toEqual(['el-db']);
    expect(filterElements(ELEMENTS, { ...none, query: '  ' })).toHaveLength(ELEMENTS.length);
  });

  it('filters by type', () => {
    expect(filterElements(ELEMENTS, { types: new Set(['data_store' as const]), query: '' }).map((e) => e.id)).toEqual(['el-db']);
    expect(filterElements(ELEMENTS, { types: new Set(['service' as const, 'external_dependency' as const]), query: '' })).toHaveLength(4);
  });

  it('keeps a dependency when either end passes, so filtering to a data store still shows what depends on it', () => {
    const rels = filterRelationships(RELATIONSHIPS, byId, { types: new Set(['data_store' as const]), query: '' });
    expect(rels.map((r) => r.id)).toEqual(['rel-checkout-db']);
    expect(filterRelationships(RELATIONSHIPS, byId, { ...none, query: 'acquirer' }).map((r) => r.id)).toEqual(['rel-payments-acquirer']);
  });

  it('flags a resource stale from half a year on', () => {
    expect(STALE_AFTER_DAYS).toBe(180);
  });
});

describe('<ArchitectureListView>', () => {
  it('prints two tables with counts that follow the filters', () => {
    expect(text(list())).toContain('Elements (5)');
    expect(text(list())).toContain('Relationships (4)');
    const filtered = text(list({ types: new Set(['data_store' as never]), query: '' }));
    expect(filtered).toContain('Elements (1)');
    expect(filtered).toContain('Relationships (1)');
  });

  it('names a dependency "A depends on B" and its type "Dependency"', () => {
    const t = text(list());
    expect(t).toContain('web-frontend depends on checkout-api');
    expect(t).toContain('Dependency');
  });

  it('writes the type of an external dependency with its kind', () => {
    expect(text(list())).toContain('External dependency, saas');
  });

  it('says what is empty in one line, differently when a filter is why', () => {
    const empty = renderToStaticMarkup(<ArchitectureListView elements={[]} relationships={[]} filters={none} onSelect={() => undefined} />);
    expect(text(empty)).toContain('No elements yet.');
    expect(text(empty)).toContain('No dependencies yet.');
    expect(text(list({ types: none.types, query: 'zzz' }))).toContain('No element matches.');
    expect(text(list({ types: none.types, query: 'zzz' }))).toContain('No dependency matches.');
  });

  it('shows a removed end as "a removed resource", never an id', () => {
    const dangling = [{ ...RELATIONSHIPS[0], id: 'rel-x', fromElementId: 'gone-1', toElementId: 'el-web' }];
    const html = renderToStaticMarkup(<ArchitectureListView elements={ELEMENTS} relationships={dangling} filters={none} onSelect={() => undefined} />);
    expect(text(html)).toContain('a removed resource depends on web-frontend');
    expect(html).not.toContain('gone-1');
  });
});
