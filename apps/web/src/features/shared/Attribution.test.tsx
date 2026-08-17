import { renderToStaticMarkup } from 'react-dom/server';
import { Attribution } from './Attribution';
import { looksLikeId } from '../../lib/attribution';

describe('<Attribution>', () => {
  it('renders role, name · label, tag and time', () => {
    const html = renderToStaticMarkup(
      <Attribution role="shared by" displayName="jhonny" edgeAgentLabel="edge-agent" tag="finding" time="08:04" />,
    );
    expect(html).toContain('shared by');
    expect(html).toContain('jhonny · edge-agent');
    expect(html).toContain('· finding');
    expect(html).toContain('· 08:04');
  });
  it('never prints an id', () => {
    const html = renderToStaticMarkup(<Attribution kind="member" />);
    expect(looksLikeId(html)).toBe(false);
    expect(html).toContain('Investigator');
  });
});
