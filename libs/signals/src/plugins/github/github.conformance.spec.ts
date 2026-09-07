// github.conformance.spec.ts, 20260906-204144-data-source-sdk (T069): the kind contract on
// the GitHub plugin with an injected fetch. GitHub is a `changes` source with no canonical
// capability object, so the suite's metrics/logs blocks are no-ops here; what it proves is
// that every advertised operation carries a valid kind, invokes against a fixture or
// rejects with an Error, and that an unknown operation never yields a healthy envelope.
// Invoke fixtures cover the raw pass-through operations; the ones that post-process a
// response (`getBlame` over GraphQL, `correlateDeploy` over a commit window) run without a
// fixture and are allowed to reject on the empty stub. No network.
import { GithubPlugin, type GithubPluginConfig } from './github.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const REPOSITORIES = { total_count: 1, repositories: [{ full_name: 'acme/checkout' }] };
const COMMITS = [{ sha: 'abc123', commit: { message: 'fix: checkout' } }];
const PULLS = [{ number: 7, title: 'fix: checkout' }];
const PULL = { number: 7, title: 'fix: checkout', merged: true };
const SEARCH = { total_count: 1, items: [{ path: 'src/checkout.ts' }] };

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

/** Answers each raw pass-through endpoint with its recorded body; anything else gets `{}`. */
const fetchStub = (async (url: string) => {
  if (url.includes('/installation/repositories')) return jsonResponse(REPOSITORIES);
  if (url.includes('/search/code')) return jsonResponse(SEARCH);
  if (url.endsWith('/pulls/7')) return jsonResponse(PULL);
  if (url.includes('/pulls')) return jsonResponse(PULLS);
  if (url.includes('/commits')) return jsonResponse(COMMITS);
  return jsonResponse({});
}) as unknown as typeof fetch;

function config(): GithubPluginConfig {
  return { getInstallationToken: async () => 'itok-conformance' };
}

sourceConformance('github', () => new GithubPlugin(config(), fetchStub), {
  invoke: {
    listInstallationRepositories: { params: {}, raw: REPOSITORIES },
    listCommits: { params: { owner: 'acme', repo: 'checkout' }, raw: COMMITS },
    listPullRequests: { params: { owner: 'acme', repo: 'checkout', state: 'closed' }, raw: PULLS },
    getPullRequest: { params: { owner: 'acme', repo: 'checkout', number: 7 }, raw: PULL },
    searchCode: { params: { query: 'checkout', owner: 'acme', repo: 'checkout' }, raw: SEARCH },
  },
  ctx: CTX,
});
