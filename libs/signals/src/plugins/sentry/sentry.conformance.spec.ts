// sentry.conformance.spec.ts, 20260906-204144-data-source-sdk (T069): the kind contract on
// the Sentry plugin with an injected fetch. Sentry advertises two raw pass-through
// operations and no canonical capability object, so the suite's shape-adapter blocks are
// no-ops; the fail-closed check runs against the real integration adapter, whose
// `verify({})` refuses before any call is made. No network.
import { SentryIntegrationAdapter } from '@landfall/integrations';
import { SentryPlugin, type SentryPluginConfig } from './sentry.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const ISSUES = [{ id: '1', title: 'ReferenceError' }];
const EVENTS = [{ eventID: 'e1', message: 'ReferenceError: x is not defined' }];

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

const fetchStub = (async (url: string) => {
  if (url.includes('/issues/1/events/')) return jsonResponse(EVENTS);
  if (url.includes('/issues/')) return jsonResponse(ISSUES);
  return jsonResponse([]);
}) as unknown as typeof fetch;

function config(): SentryPluginConfig {
  return { apiBase: 'https://sentry.io', authToken: 'sntrys_conformance', orgSlug: 'acme-inc', defaultProjectSlug: 'backend' };
}

sourceConformance('sentry', () => new SentryPlugin(config(), fetchStub), {
  invoke: {
    listIssues: { params: {}, raw: ISSUES },
    listIssueEvents: { params: { issueId: '1' }, raw: EVENTS },
  },
  adapter: new SentryIntegrationAdapter(),
  ctx: CTX,
});
