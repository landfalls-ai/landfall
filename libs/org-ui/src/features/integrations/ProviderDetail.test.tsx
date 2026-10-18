// ProviderDetail.test.tsx — a `boolean` schema field (the self-hosted providers'
// "allow plain http to a private address") renders as a checkbox with its help
// text, reflecting the STORED value, while every other field stays an input.
// Rendered with react-dom/server (no jsdom here).
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderDetail, SAVE_TIP, SECRET_FIELD_HINT, TEST_TIP } from './ProviderDetail';
import { URL_FORMAT_HINT } from './fieldHelp';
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

// specs/20261018-ui-overhaul (T056, FR-004): help leaves the placeholder.
const slack: Provider = {
  id: 'slack',
  name: 'Slack',
  capabilities: ['chat'],
  docsPath: 'integrations/slack',
  configSchema: {
    fields: [
      { key: 'botToken', label: 'Bot token', type: 'secret', required: true, help: 'Slack app bot token with chat:write and users:read' },
      { key: 'defaultChannel', label: 'Default channel', type: 'text', required: false, help: 'e.g. #incidents' },
      { key: 'workspace', label: 'Workspace', type: 'text', required: false, help: 'The Slack workspace name' },
      { key: 'region', label: 'Region', type: 'select', required: false, options: ['us', 'eu'], help: 'EU accounts use the EU host' },
    ],
  },
};

describe('ProviderDetail: field help', () => {
  const html = render(slack);

  it('puts each field help behind an InfoTip beside its label, not in the placeholder', () => {
    for (const label of ['Bot token', 'Default channel', 'Workspace', 'Region']) {
      expect(html).toContain(`aria-label="About ${label}"`);
    }
    expect(html).not.toContain('placeholder="Slack app bot token');
    expect(html).not.toContain('placeholder="The Slack workspace name"');
  });

  it('keeps only an example value as a placeholder, and none on a secret', () => {
    expect(html).toContain('placeholder="#incidents"');
    expect(html).not.toMatch(/type="password"[^>]*placeholder=/);
    expect(html).not.toMatch(/placeholder=[^>]*type="password"/);
  });

  it('marks required fields and keeps the vault line visible under the secret only', () => {
    expect(html).toContain('ds-field-required');
    expect(SECRET_FIELD_HINT).toBe('Stored in the vault. Never shown again.');
    expect(html.match(/Stored in the vault\. Never shown again\./g)).toHaveLength(1);
  });

  it('drops the scope chips and the footer paragraph, and keeps one-line tips', () => {
    expect(html).not.toContain('Scopes / capabilities');
    expect(html).not.toContain('integ-scope');
    expect(html).not.toContain('Test validates live');
    expect(html).not.toContain('credential wall');
    expect(TEST_TIP).toBe('Checks the credentials live. Saves nothing.');
    expect(SAVE_TIP).toContain('Secrets go to the vault.');
    expect(html).toContain('aria-label="About saving"');
    expect(html).toContain('>Test connection<');
    expect(html).toContain('>Save integration<');
  });

  it('says Connected or Not connected in the head, with a Setup docs link', () => {
    expect(html).toContain('Not connected');
    expect(html).not.toContain('Not configured');
    expect(html).toContain('Setup docs');
    expect(render({ ...slack, configured: true })).toContain('>Connected<');
  });
});

// A required format stays visible: a placeholder is gone once typing starts and
// a tooltip never opens on touch.
const remote: Provider = {
  id: 'remote-source',
  name: 'Remote source',
  capabilities: ['telemetry'],
  configSchema: {
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url',
        required: true,
        help: 'Where the service listens: https://source.example.com for HTTP, or grpcs://source.example.com:443 for gRPC.',
      },
      {
        key: 'siteUrl',
        label: 'Site address',
        type: 'url',
        required: true,
        help: 'Your Jira Cloud address, such as https://acme.atlassian.net, with no path',
      },
      { key: 'apiBase', label: 'API base override', type: 'url', required: false, help: 'Leave blank for real Datadog. Set only to point at a compatible endpoint.' },
      { key: 'projectKey', label: 'Project key', type: 'text', required: true, help: 'Where follow-ups are created, such as OPS' },
    ],
  },
};

describe('ProviderDetail: required formats stay visible', () => {
  const html = render(remote);

  it('shows the sentence that states the format under a URL field, and keeps the help in the InfoTip', () => {
    expect(html).toContain('Where the service listens: https://source.example.com for HTTP, or grpcs://source.example.com:443 for gRPC.</p>');
    expect(html).toContain('Your Jira Cloud address, such as https://acme.atlassian.net, with no path</p>');
    expect(html).toContain('aria-label="About Base URL"');
    expect(html).toContain('aria-label="About Site address"');
  });

  it('falls back to a plain full-URL line when a URL field names no format', () => {
    expect(URL_FORMAT_HINT).toBe('A full URL, starting with https://');
    expect(html).toContain(`${URL_FORMAT_HINT}</p>`);
  });

  it('adds no hint to a text field whose help names no format', () => {
    expect(html.match(/ds-field-hint/g)).toHaveLength(3);
    expect(html).not.toContain('Where follow-ups are created, such as OPS</p>');
  });
});
