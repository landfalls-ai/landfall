// ArchitectureDetailPanel.test.tsx — the one side panel of the Architecture page (specs/20261018-ui-overhaul,
// T075, FR-029). String-rendered; the why content under it is the Company second brain's own panel, which
// shows its loading state until a fetch settles, so what is asserted here is this panel's own part: the
// facts, who may Edit and Delete, the Sources list, and what the pure helpers decide.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchitectureDetailPanel, describeSelection, sourceLines, type ArchitectureDetailPanelProps } from './ArchitectureDetailPanel';
import { ELEMENTS, PICTURE_VIEW, RELATIONSHIPS } from './architecture.fixtures';

jest.mock('../../api', () => ({
  ...jest.requireActual('../../api/architectureMap'),
  getArchitectureElementWhy: jest.fn(),
  getArchitectureRelationshipWhy: jest.fn(),
}));

const noop = async (): Promise<void> => undefined;
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

function panel(selection: ArchitectureDetailPanelProps['selection'], over: Partial<ArchitectureDetailPanelProps> = {}): string {
  const description = describeSelection(PICTURE_VIEW, ELEMENTS, RELATIONSHIPS, selection);
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ArchitectureDetailPanel
        slug="acme"
        isAdmin
        selection={selection}
        description={description}
        sourceTitles={[]}
        busy={false}
        onSelect={() => undefined}
        onSave={noop}
        onDelete={noop}
        {...over}
      />
    </QueryClientProvider>,
  );
}

describe('describeSelection', () => {
  it('describes a resource: its title, the matching element, and the resources on either side by name', () => {
    const d = describeSelection(PICTURE_VIEW, ELEMENTS, RELATIONSHIPS, { kind: 'element', id: 'el-checkout' });
    expect(d.kind).toBe('element');
    expect(d.title).toBe('checkout-api');
    expect(d.element?.id).toBe('el-checkout');
    expect(d.dependsOn.map((c) => c.title)).toEqual(['payments-api', 'payments-db']);
    expect(d.usedBy.map((c) => c.title)).toEqual(['web-frontend']);
    expect(d.preview).toEqual({ title: 'checkout-api', type: 'service', assumed: false });
  });

  it('describes a dependency as "A depends on B" with its two ends', () => {
    const d = describeSelection(PICTURE_VIEW, ELEMENTS, RELATIONSHIPS, { kind: 'relationship', id: 'rel-checkout-db' });
    expect(d.kind).toBe('relationship');
    expect(d.title).toBe('checkout-api depends on payments-db');
    expect(d.dependsOn.map((c) => c.title)).toEqual(['payments-db']);
    expect(d.usedBy.map((c) => c.title)).toEqual(['checkout-api']);
    expect(d.preview?.assumed).toBe(true);
  });

  it('still names something the picture does not hold, from the element list', () => {
    const d = describeSelection({ nodes: [], edges: [] }, ELEMENTS, RELATIONSHIPS, { kind: 'element', id: 'el-db' });
    expect(d.title).toBe('payments-db');
    expect(d.dependsOn).toEqual([]);
  });

  it('is safe for an id nobody knows', () => {
    expect(describeSelection(PICTURE_VIEW, ELEMENTS, RELATIONSHIPS, { kind: 'element', id: 'nope' }).title).toBe('A resource');
    expect(describeSelection(PICTURE_VIEW, ELEMENTS, RELATIONSHIPS, { kind: 'relationship', id: 'nope' }).title).toBe('A dependency');
  });
});

describe('sourceLines', () => {
  it('lists the documents, then where else it was learned, in words', () => {
    expect(sourceLines(['topology-2026.pdf'], ['document', 'aws', 'incident'])).toEqual(['topology-2026.pdf', 'Cloud account (AWS)', 'Incident']);
  });
  it('says a removed document was removed, and does not repeat a document origin as a second line', () => {
    expect(sourceLines(['A document since removed'], ['upload'])).toEqual(['A document since removed']);
  });
  it('names an origin when no document is listed', () => {
    expect(sourceLines([], ['document'])).toEqual(['Document']);
  });
  it('reads "Added by hand" when nothing else is on record', () => {
    expect(sourceLines([], [])).toEqual(['Added by hand']);
    expect(sourceLines([], ['manual'])).toEqual(['Added by hand']);
    expect(sourceLines([])).toEqual(['Added by hand']);
  });
});

describe('<ArchitectureDetailPanel>', () => {
  it('shows what the resource is: type, known or assumed, confirmed or not, corrected', () => {
    const html = panel({ kind: 'element', id: 'el-checkout' });
    const t = text(html);
    expect(t).toContain('Service');
    expect(t).toContain('Known');
    expect(t).toContain('Confirmed');
    expect(t).toContain('Corrected');
    expect(t).toContain('Takes orders and calls payments.');
    expect(panel({ kind: 'element', id: 'el-payments' })).toContain('Assumed from incidents');
    expect(text(panel({ kind: 'element', id: 'el-payments' }))).toContain('Unconfirmed');
  });

  it('gives an administrator Edit and Delete for a resource, and a member neither', () => {
    const admin = panel({ kind: 'element', id: 'el-checkout' });
    expect(admin).toContain('>Edit<');
    expect(admin).toContain('>Delete<');
    const member = panel({ kind: 'element', id: 'el-checkout' }, { isAdmin: false });
    expect(member).not.toContain('>Edit<');
    expect(member).not.toContain('>Delete<');
  });

  it('gives a dependency Delete but no Edit', () => {
    const html = panel({ kind: 'relationship', id: 'rel-checkout-db' });
    expect(html).toContain('>Delete<');
    expect(html).not.toContain('>Edit<');
    expect(text(html)).toContain('Dependency');
  });

  it('keeps the two-step delete: the first button is Delete, and "Confirm delete" only appears after it', () => {
    expect(panel({ kind: 'element', id: 'el-checkout' })).not.toContain('Confirm delete');
  });

  it('opens the edit form with the element\'s own values, and hides the actions while editing', () => {
    const html = panel({ kind: 'element', id: 'el-acquirer' }, { initiallyEditing: true });
    expect(html).toContain('data-testid="architecture-edit-form"');
    expect(html).toContain('value="card-acquirer"');
    expect(html).toContain('>Save<');
    expect(html).toContain('>Cancel<');
    expect(html).toContain('External kind');
    expect(html).toContain('<option value="saas" selected="">SaaS</option>');
    expect(html).not.toContain('>Delete<');
  });

  it('has no External kind field for a service', () => {
    expect(panel({ kind: 'element', id: 'el-web' }, { initiallyEditing: true })).not.toContain('External kind');
  });

  it('puts the provenance in a Sources list in plain words, never as a monospace line', () => {
    const html = panel({ kind: 'element', id: 'el-payments' }, { sourceTitles: ['topology-2026.pdf', 'A document since removed'] });
    expect(html).toContain('aria-label="Sources"');
    expect(html).toContain('<li>topology-2026.pdf</li>');
    expect(html).toContain('<li>A document since removed</li>');
    expect(html).not.toContain('ds-mono');
    expect(text(html)).not.toContain('from:');
  });

  it('says "Added by hand" for a resource with no sources at all', () => {
    expect(panel({ kind: 'element', id: 'el-web' }, { sourceTitles: [], description: describeSelection({ nodes: [], edges: [] }, ELEMENTS, RELATIONSHIPS, { kind: 'element', id: 'el-web' }) })).toContain('<li>Added by hand</li>');
  });

  it('carries the why content: the second brain\'s own panel, closed over its own header and foot by the page\'s CSS', () => {
    const html = panel({ kind: 'element', id: 'el-checkout' });
    expect(html).toContain('data-testid="architecture-why"');
    expect(html).toContain('Depends on');
  });
});
