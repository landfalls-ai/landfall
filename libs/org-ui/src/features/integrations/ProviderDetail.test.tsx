// ProviderDetail.test.tsx — a `boolean` schema field (the self-hosted providers'
// "allow plain http to a private address") renders as a checkbox with its help
// text, reflecting the STORED value, while every other field stays an input.
// Rendered with react-dom/server (no jsdom here).
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderDetail } from './ProviderDetail';
import type { Provider } from '../../api';

const prometheus: Provider = {
  id: 'prometheus',
  name: 'Prometheus',
  capabilities: ['telemetry'],
  configSchema: {
    fields: [
      { key: 'baseUrl', label: 'Base URL', type: 'url', required: true },
      {
        key: 'allowPlainHttpPrivate',
        label: 'Allow plain http to a private address (this network only)',
        type: 'boolean',
        required: false,
        help: 'Off by default. Only an org admin can change this.',
      },
    ],
  },
};

const render = (provider: Provider) =>
  renderToStaticMarkup(
    <ProviderDetail provider={provider} onTest={async () => ({ ok: true, status: 'connected' })} onSave={async () => undefined} saving={false} />,
  );

describe('ProviderDetail — boolean fields', () => {
  it('renders the opt-in as an unchecked checkbox with its label and help text by default', () => {
    const html = render(prometheus);
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
    expect(html).toContain('Allow plain http to a private address (this network only)');
    expect(html).toContain('Only an org admin can change this.');
    // The URL field is still a text input.
    expect(html).toContain('type="text"');
  });

  it('shows the stored value when the connection already has it on', () => {
    const html = render({ ...prometheus, configured: true, nonSecrets: { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: 'true' } });
    expect(html).toContain('checked=""');
  });
});
