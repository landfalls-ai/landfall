// ResourcePage — feature 20260921-112107 (T012); specs/20261018-ui-overhaul (T076). String-rendered with a
// pre-seeded query cache (no network): the sections, their rows, and the links each row carries. The page
// leaves out a section with nothing in it, says so once when neither incidents nor widgets used the entity,
// writes times as "3 days ago", and links into the Company second brain with the search applied.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ResourcePage } from './ResourcePage';
import type { ResourcePageView } from '../../api/resources';

const daysAgo = (d: number): string => new Date(Date.now() - d * 86_400_000).toISOString();
const inc = (n: number, id: string, createdAt = daysAgo(3)): ResourcePageView['triggered'][number] => ({ id, number: n, displayId: `Acme ${n}`, title: `Incident ${n}`, status: 'investigating', severity: 'sev2', createdAt });
const view: ResourcePageView = {
  entity: { kind: 'cloudfront_distribution', id: 'E123ABC' },
  key: 'cloudfront_distribution:E123ABC',
  architecture: { id: 'el1', elementType: 'external_dependency', title: 'CloudFront (checkout)', summary: 'the CDN', confidence: 'established' },
  triggered: [inc(42, 'i42')],
  widgets: [{ incident: inc(41, 'i41', daysAgo(20)), widgets: [{ widgetId: 'w-5xx', title: '5xx rate', type: 'chart', builtAt: daysAgo(2) }] }],
  totals: { triggered: 3, widgets: 1 },
};

function render(key: string | null, data?: ResourcePageView): string {
  const qc = new QueryClient();
  if (key && data) qc.setQueryData(['resource-page', 'acme', key], data);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ResourcePage slug="acme" resourceKey={key} />
    </QueryClientProvider>,
  );
}
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('<ResourcePage>', () => {
  it('says no resource is selected, in a title and one line, without repeating the shell title', () => {
    const html = render(null);
    expect(text(html)).toContain('No resource selected.');
    expect(text(html)).toContain('Open one from an entity chip in a widget or an incident alert.');
    expect(html).not.toContain('data-rp-section');
    expect(html).not.toContain('<h2');
  });

  it('renders the entity, the architecture match, both incident sections, the widget link and the overflow count', () => {
    const html = render(view.key, view);
    expect(html).toContain('data-entity-key="cloudfront_distribution:E123ABC"');
    expect(html).toContain('data-rp-section="architecture"');
    expect(html).toContain('CloudFront (checkout)');
    expect(html).toContain('data-rp-section="triggered"');
    expect(html).toContain('Acme 42');
    expect(html).toContain('and 2 more');
    expect(html).toContain('data-rp-section="widgets"');
    expect(html).toContain('data-widget="w-5xx"');
    expect(html).toMatch(/warroom=1&amp;slug=acme&amp;incident=i41&amp;widget=w-5xx/);
  });

  it('names the three sections Architecture, Incidents and Read by widgets', () => {
    const html = render(view.key, view);
    expect(html).toContain('>Architecture</h3>');
    expect(html).toContain('>Incidents</h3>');
    expect(html).toContain('>Read by widgets</h3>');
    expect(html).not.toContain('In the architecture map');
    expect(html).not.toContain('Triggered these incidents');
  });

  it('writes times as "3 days ago", with the exact time on hover and as hidden text, never a visible full date and time', () => {
    const html = render(view.key, view);
    expect(text(html)).toContain('3 days ago');
    expect(text(html)).toContain('2 weeks ago');
    expect(html).toMatch(/<time class="rp-incident-date" dateTime="[^"]+" title="[^"]+">3 days ago<span class="ds-table-sr">, [^<]+<\/span><\/time>/);
    // What a sighted reader sees: the hidden exact time is not part of it.
    const seen = html.replace(/<span class="ds-table-sr">[^<]*<\/span>/g, '');
    expect(text(seen)).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{2,4}, \d/);
  });

  it('shows the entity chip, and the entity\'s own name as the heading only when it has one', () => {
    expect(render(view.key, view)).not.toContain('<h2');
    const named: ResourcePageView = { ...view, entity: { ...view.entity, label: 'Checkout CDN' } };
    const html = render(view.key, named);
    expect(html).toContain('<h2 class="rp-name">Checkout CDN</h2>');
    expect(html).toContain('data-entity-key="cloudfront_distribution:E123ABC"');
  });

  it('leaves out a section with nothing in it', () => {
    const onlyWidgets: ResourcePageView = { ...view, architecture: null, triggered: [], totals: { triggered: 0, widgets: 1 } };
    const html = render(view.key, onlyWidgets);
    expect(html).not.toContain('data-rp-section="architecture"');
    expect(html).not.toContain('data-rp-section="triggered"');
    expect(html).toContain('data-rp-section="widgets"');
    expect(html).not.toContain('data-rp-section="empty"');
  });

  it('says once that nothing used the entity, instead of one empty sentence per section', () => {
    const empty: ResourcePageView = { ...view, architecture: null, triggered: [], widgets: [], totals: { triggered: 0, widgets: 0 } };
    const html = render(view.key, empty);
    expect(html).not.toContain('data-rp-section="architecture"');
    expect(html).not.toContain('data-rp-section="triggered"');
    expect(html).not.toContain('data-rp-section="widgets"');
    expect(html.match(/data-rp-section="empty"/g)).toHaveLength(1);
    expect(text(html)).toContain('No incident or widget has used this yet.');
    expect(text(html)).not.toContain('No incident was triggered about this entity.');
    expect(text(html)).not.toContain('No widget has read this entity yet.');
  });

  it('links to the Company second brain with the search applied', () => {
    const html = render(view.key, view);
    expect(text(html)).toContain('Open in Company second brain');
    expect(html).toMatch(/href="[^"]*tab=grandbo&amp;q=E123ABC"/);
  });
});
