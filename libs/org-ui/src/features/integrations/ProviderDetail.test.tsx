// ProviderDetail.test.tsx — a `boolean` schema field (the self-hosted providers'
// "allow plain http to a private address") renders as a checkbox with its help
// text, reflecting the STORED value, while every other field stays an input.
// Rendered with react-dom/server (no jsdom here).
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ProviderDetail,
  SAVE_TIP,
  SECRET_FIELD_HINT,
  STORED_SECRET_HINT,
  TEST_TIP,
  savedValuesOf,
  storedSecretKeysOf,
  testConfigOf,
  untypedStoredSecretsOf,
} from './ProviderDetail';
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

// Live Edge run (2026-10-18): reopening a configured provider showed only the placeholder, so a
// saved base URL could not be seen. The form now starts from the saved NON-secret values; secrets
// stay blank because the listing never carries one and saving still wants each typed again.
const grafana: Provider = {
  id: 'grafana',
  name: 'Grafana',
  capabilities: ['telemetry'],
  configSchema: {
    fields: [
      { key: 'baseUrl', label: 'Base URL', type: 'url', required: true, help: 'e.g. https://grafana.example.com' },
      { key: 'apiToken', label: 'API token', type: 'secret', required: true },
      { key: 'orgId', label: 'Organization ID', type: 'text', required: false },
      { key: 'region', label: 'Region', type: 'select', required: false, options: ['us', 'eu'] },
    ],
  },
};
const saved = { baseUrl: 'https://grafana.acme.test', orgId: '7', region: 'eu' };

describe('ProviderDetail: a configured provider shows its saved non-secret values', () => {
  const html = render({ ...grafana, configured: true, secretKeys: ['apiToken'], nonSecrets: saved });

  it('fills the base URL and the other plain fields, not just the placeholder', () => {
    expect(html).toContain('value="https://grafana.acme.test"');
    expect(html).toContain('value="7"');
    expect(html).toMatch(/<option value="eu" selected="">eu<\/option>/);
  });

  it('leaves a stored secret blank and says Save drops it unless it is typed again', () => {
    expect(html).toMatch(/<input[^>]*type="password"[^>]*value=""/);
    expect(html).toContain(STORED_SECRET_HINT);
    expect(html).not.toContain(SECRET_FIELD_HINT);
  });

  it('keeps the plain vault line on a secret the connection does not store', () => {
    expect(render({ ...grafana, configured: true, secretKeys: [], nonSecrets: saved })).toContain(SECRET_FIELD_HINT);
    expect(render(grafana)).toContain(SECRET_FIELD_HINT);
  });

  it('never reads a secret field from the stored values, even one stored under its key', () => {
    const leaky = render({ ...grafana, configured: true, nonSecrets: { ...saved, apiToken: 'glsa_SHOULD_NEVER_BE_SHOWN' } });
    expect(leaky).not.toContain('glsa_SHOULD_NEVER_BE_SHOWN');
    expect(savedValuesOf({ ...grafana, nonSecrets: { ...saved, apiToken: 'x' } })).not.toHaveProperty('apiToken');
  });

  it('starts empty for a provider that is not connected yet, with the example as the placeholder', () => {
    const fresh = render(grafana);
    expect(fresh).not.toContain('value="https://grafana.acme.test"');
    expect(fresh).toContain('placeholder="https://grafana.example.com"');
  });
});

describe('savedValuesOf', () => {
  it('keeps only fields the schema has, as strings', () => {
    expect(savedValuesOf({ ...grafana, nonSecrets: { ...saved, somethingElse: 'x', verifiedAt: '2026-10-01' } })).toEqual({
      baseUrl: 'https://grafana.acme.test',
      orgId: '7',
      region: 'eu',
    });
    // A stored number reads as its text; an empty or missing value is not a value.
    expect(savedValuesOf({ ...grafana, nonSecrets: { orgId: 7 as unknown as string, baseUrl: '' } })).toEqual({ orgId: '7' });
    expect(savedValuesOf(grafana)).toEqual({});
  });

  it('drops a saved select value the field no longer offers', () => {
    expect(savedValuesOf({ ...grafana, nonSecrets: { region: 'ap' } })).toEqual({});
  });

  it('keeps a saved on or off for a checkbox, so saving sends it back rather than dropping it', () => {
    expect(savedValuesOf({ ...prometheus, nonSecrets: { baseUrl: 'http://10.0.1.60:9090', allowPlainHttpPrivate: 'true' } })).toEqual({
      baseUrl: 'http://10.0.1.60:9090',
      allowPlainHttpPrivate: 'true',
    });
    expect(savedValuesOf({ ...prometheus, nonSecrets: { allowPlainHttpPrivate: 'false' } })).toEqual({ allowPlainHttpPrivate: 'false' });
  });

  it('reads the connection the form saves to, not whichever was configured first', () => {
    const connection = (connectionId: string, baseUrl: string) => ({
      integrationId: 'grafana',
      connectionId,
      nonSecrets: { baseUrl },
      secretKeys: ['apiToken'],
      configuredAt: '2026-10-01T00:00:00Z',
    });
    const two: Provider = {
      ...grafana,
      nonSecrets: { baseUrl: 'https://eu-west.test' },
      connections: [connection('eu-west', 'https://eu-west.test'), connection('default', 'https://grafana.acme.test')],
    };
    expect(savedValuesOf(two)).toEqual({ baseUrl: 'https://grafana.acme.test' });
    // With no default connection, saving would create one: nothing of another connection is carried over.
    expect(savedValuesOf({ ...two, connections: [connection('eu-west', 'https://eu-west.test')] })).toEqual({});
  });

  it('gives each provider its own values, so one provider never shows another one', () => {
    const a = savedValuesOf({ ...grafana, nonSecrets: { baseUrl: 'https://a.test' } });
    const b = savedValuesOf({ ...prometheus, nonSecrets: { baseUrl: 'https://b.test' } });
    expect(a).toEqual({ baseUrl: 'https://a.test' });
    expect(b).toEqual({ baseUrl: 'https://b.test' });
  });
});

// Fable pre-merge review, finding 1: the prefilled form must not make Test probe without the stored
// secret. An untouched configured form sends `{}`, which the server reads as "check what is stored"
// (feature 081); sending the saved non-secrets alone would fail, record a failed check on a working
// connection, and could email the admins.
describe('testConfigOf', () => {
  const configured: Provider = { ...grafana, configured: true, secretKeys: ['apiToken'], nonSecrets: saved };

  it('asks the server to check what is stored when nothing was changed', () => {
    expect(testConfigOf(configured, savedValuesOf(configured))).toEqual({});
    expect(testConfigOf(configured, { ...savedValuesOf(configured), apiToken: '' })).toEqual({});
  });

  it('tests what was typed once a secret is typed or a value changes', () => {
    const typed = { ...savedValuesOf(configured), apiToken: 'glsa_new' };
    expect(testConfigOf(configured, typed)).toEqual(typed);
    const moved = { ...savedValuesOf(configured), baseUrl: 'https://grafana2.acme.test' };
    expect(testConfigOf(configured, moved)).toEqual(moved);
    const cleared = { ...savedValuesOf(configured), orgId: '' };
    expect(testConfigOf(configured, cleared)).toEqual(cleared);
  });

  it('always tests what was typed before the provider is connected', () => {
    expect(testConfigOf(grafana, {})).toEqual({});
    expect(testConfigOf(grafana, { baseUrl: 'https://g.test' })).toEqual({ baseUrl: 'https://g.test' });
  });
});

describe('storedSecretKeysOf', () => {
  it('names the secrets of the connection the form saves to, and none before it is connected', () => {
    expect(storedSecretKeysOf({ ...grafana, configured: true, secretKeys: ['apiToken'] })).toEqual(['apiToken']);
    expect(storedSecretKeysOf({ ...grafana, secretKeys: ['apiToken'] })).toEqual([]);
    const conn = (connectionId: string, secretKeys: string[]) => ({
      integrationId: 'grafana',
      connectionId,
      nonSecrets: {},
      secretKeys,
      configuredAt: '2026-10-18T00:00:00Z',
    });
    expect(
      storedSecretKeysOf({ ...grafana, configured: true, connections: [conn('eu-west', ['x']), conn('default', ['apiToken'])] }),
    ).toEqual(['apiToken']);
    expect(storedSecretKeysOf({ ...grafana, configured: true, connections: [conn('eu-west', ['apiToken'])] })).toEqual([]);
  });
});

// The automated PR review on #2403: an admin who changes only the base URL of a working connection and
// presses Test must not probe without the stored token (a failed check on the connection, and an email
// to the admins). The form asks for the secret instead; the server never fills a stored secret into
// typed values, since a changed URL would carry the vault's token to another host.
describe('untypedStoredSecretsOf', () => {
  const configured: Provider = { ...grafana, configured: true, secretKeys: ['apiToken'], nonSecrets: saved };

  it('names a stored secret left blank once a value changed', () => {
    const moved = { ...savedValuesOf(configured), baseUrl: 'https://grafana2.acme.test' };
    expect(untypedStoredSecretsOf(configured, moved)).toEqual(['API token']);
  });

  it('asks for nothing when nothing changed, when the secret is typed, or before the provider is connected', () => {
    expect(untypedStoredSecretsOf(configured, savedValuesOf(configured))).toEqual([]);
    expect(untypedStoredSecretsOf(configured, { ...savedValuesOf(configured), baseUrl: 'https://g2.test', apiToken: 'glsa_new' })).toEqual([]);
    expect(untypedStoredSecretsOf(grafana, { baseUrl: 'https://g.test' })).toEqual([]);
  });

  it('does not ask for a secret the connection never stored', () => {
    const noToken: Provider = { ...configured, secretKeys: [] };
    expect(untypedStoredSecretsOf(noToken, { ...savedValuesOf(noToken), baseUrl: 'https://g2.test' })).toEqual([]);
  });
});
