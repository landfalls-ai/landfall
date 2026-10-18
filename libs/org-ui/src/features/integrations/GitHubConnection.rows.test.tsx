// GitHubConnection.rows.test.tsx: specs/20261018-ui-overhaul (T056, review
// phase 4 findings 14 and 15). The repository and workflow rows used to be bare
// inputs labelled by their placeholders in an inline 1fr 1fr 1fr auto grid that
// overflowed a 390px sheet. Now each input has a real label, the row is a CSS
// class that stacks one field per line when the pane is narrow, and only the
// pane's own footer is the sticky save bar.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Provider } from '../../api';
import { GitHubConnection } from './GitHubConnection';

// The wire sends arrays and numbers in `nonSecrets` although the client types it as strings.
const nonSecrets = {
  orgLogin: 'acme',
  installationId: '4242',
  repoMappings: [
    { service: 'checkout-api', owner: 'acme', repo: 'checkout' },
    { service: 'search', owner: 'acme', repo: 'search', provenance: 'automatic', status: 'pending-confirmation', confidence: 0.82 },
  ],
  enabledEventTypes: ['workflow_run_failed'],
  deployCriticalWorkflows: [{ owner: 'acme', repo: 'checkout', workflowFile: '.github/workflows/deploy.yml' }],
} as unknown as Record<string, string>;

const connected: Provider = {
  id: 'github',
  name: 'GitHub',
  capabilities: ['source-control'],
  configSchema: { fields: [] },
  configured: true,
  nonSecrets,
};

function render(provider: Provider): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <GitHubConnection provider={provider} slug="acme" />
    </QueryClientProvider>,
  );
}

describe('GitHubConnection: repository and workflow rows', () => {
  const html = render(connected);

  it('labels every input with real text, not a placeholder', () => {
    // Two mappings (service, owner, repository) and one workflow (owner, repository, file).
    expect(html.match(/<label class="integ-cell"><span class="integ-cell-label">Service name<\/span>/g)).toHaveLength(2);
    expect(html.match(/<span class="integ-cell-label">Owner<\/span>/g)).toHaveLength(3);
    expect(html.match(/<span class="integ-cell-label">Repository<\/span>/g)).toHaveLength(3);
    expect(html.match(/<span class="integ-cell-label">Workflow file<\/span>/g)).toHaveLength(1);
    for (const placeholder of ['placeholder="service name"', 'placeholder="owner"', 'placeholder="repo"']) {
      expect(html).not.toContain(placeholder);
    }
    // The one placeholder left is an example of the format, beside a label.
    expect(html).toContain('placeholder=".github/workflows/deploy.yml"');
  });

  it('lays the rows out with classes that wrap, not an inline three-column grid', () => {
    expect(html.match(/class="integ-row"/g)).toHaveLength(3);
    expect(html.match(/class="integ-rows"/g)).toHaveLength(2);
    expect(html).not.toContain('gridTemplateColumns');
    expect(html).not.toContain('grid-template-columns');
  });

  it('keeps the unconfirmed automatic mapping distinct, with Confirm and a Remove that names its row', () => {
    expect(html).toContain('needs confirmation');
    expect(html.match(/>Confirm</g)).toHaveLength(1);
    expect(html).toContain('aria-label="Remove the mapping for checkout-api"');
    expect(html).toContain('aria-label="Remove the mapping for search"');
    expect(html).toContain('aria-label="Remove the workflow .github/workflows/deploy.yml"');
  });

  it('makes only the save row the sticky footer', () => {
    expect(html.match(/integ-actions--footer/g)).toHaveLength(1);
    const notConnected = render({ ...connected, configured: false, nonSecrets: {} });
    // The Connect GitHub row is an ordinary row, not the pane's footer.
    expect(notConnected).toContain('class="integ-actions"');
    expect(notConnected).not.toContain('integ-actions--footer');
  });
});
