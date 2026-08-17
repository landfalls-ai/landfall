import { renderToStaticMarkup } from 'react-dom/server';
import { CardActions } from './CardActions';

describe('<CardActions> (FR-015)', () => {
  it('offers expand and open when given both', () => {
    const html = renderToStaticMarkup(<CardActions title="report.html" expanded={() => 'x'} openUrl="blob:x" />);
    expect(html).toContain('expand');
    expect(html).toContain('open');
  });
  it('renders nothing with no capabilities', () => {
    expect(renderToStaticMarkup(<CardActions title="t" />)).toBe('');
  });
  it('widgets get expand only (no standalone document, research R9)', () => {
    const html = renderToStaticMarkup(<CardActions title="chart" expanded={() => 'x'} />);
    expect(html).toContain('expand');
    expect(html).not.toContain('↗ open');
  });
});
