// The stale-integration email links into the web app (the org's Integrations
// tab), so it must be built on the web address. It used the API's host, where
// that link is not a page.
import { IntegrationStaleNotifier } from './integration-stale-notifier';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({ membership: { findMany: jest.fn(async () => [{ user: { email: 'owner@example.com' } }]) } }),
  ),
}));

const API = 'https://api.landfalls.ai';
const WEB = 'https://app.landfalls.ai';

describe('IntegrationStaleNotifier link', () => {
  it('points at the web app, never the API host', async () => {
    const send = jest.fn(async () => undefined);
    const notifier = new IntegrationStaleNotifier(
      {} as never,
      { send } as never,
      { publicBaseUrl: API, webBaseUrl: WEB } as never,
    );
    await notifier.notify({
      tenantId: '11111111-1111-4111-8111-111111111111',
      slug: 'acme',
      providerName: 'Kubernetes cluster',
      connectionName: null,
      detail: null,
      integrationId: 'i1',
      connectionId: 'c1',
    } as never);

    expect(send).toHaveBeenCalledTimes(1);
    const email = (send.mock.calls[0] as unknown as [string, { html: string; text: string }])[1];
    expect(email.text).toContain(`${WEB}/?org=1&slug=acme&tab=integrations`);
    expect(email.html).not.toContain(API);
    expect(email.text).not.toContain(API);
  });
});
