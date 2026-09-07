// GitHub read-only source plugin (feature 20260818, US2/US3 —
// specs/20260818-github-repo-integration). Code search, file contents,
// commit/PR history, diffs, blame, and deploy correlation, backed by plain
// `fetch` against GitHub's REST + GraphQL APIs (GraphQL is needed only for
// `getBlame` — REST has no blame endpoint). No SDK: matches every other
// plugin/adapter in this codebase, and specifically avoids the `@octokit/*`
// family, which ships pure ESM and does not survive this repo's ts-jest
// transform (see `github-app-auth.ts`'s header comment for the concrete
// failure).
//
// RAW passthrough, same as every other plugin: each operation returns
// GitHub's response verbatim as `RawResult.raw` — no normalization.
//
// SCOPE ENFORCEMENT IS GITHUB'S, NOT THIS PLUGIN'S: an installation access
// token is itself scoped server-side to the repos the org granted, so a
// request for a repo outside that grant fails at GitHub (404/403) without
// this plugin needing to fetch and cache a parallel "granted repos" list
// that could drift from what the installation actually grants. This is
// simpler than `contracts/github-signal-plugin.md`'s original
// "check scope before calling" framing and has no second source of truth —
// GitHub's own access control is authoritative by construction.

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult, type SourcePlugin } from '../plugin';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';

/** What this plugin needs from the platform-level GitHub App auth
 * (`@landfall/integrations`'s `GithubAppAuth`) — injected as a closure so
 * this package never depends on `@landfall/integrations` directly and never
 * holds credential material of its own. */
export interface GithubPluginConfig {
  getInstallationToken: () => Promise<string>;
}

function enc(value: unknown): string {
  return encodeURIComponent(String(value ?? ''));
}

/** Read-only plugin for the `github` source. Owns no credential — mints a
 * token on demand via the injected `getInstallationToken` for every call
 * (cheap: `GithubAppAuth` caches it, this plugin does not need to). */
export class GithubPlugin implements SourcePlugin {
  readonly source = 'github';

  constructor(
    private readonly config: GithubPluginConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'searchCode',
        kind: 'changes',
        description:
          'GitHub code search — file-level matches only, no line number (research D12). ' +
          'Follow with getFileContents to locate a specific line within a matched file.',
        params: { query: 'search terms', owner: 'optional, scopes to one org', repo: 'optional, scopes to one repo' },
      },
      {
        operation: 'getFileContents',
        kind: 'changes',
        description: "A file's contents at a ref (default: the repo's default branch).",
        params: { owner: '', repo: '', path: '', ref: 'optional commit SHA or branch' },
      },
      {
        operation: 'listCommits',
        kind: 'changes',
        description: 'Commit history for a repo, optionally bounded to a path or time window.',
        params: { owner: '', repo: '', path: 'optional', since: 'optional ISO8601', until: 'optional ISO8601', sha: 'optional starting branch/SHA' },
      },
      {
        operation: 'listPullRequests',
        kind: 'changes',
        description: 'Recent pull requests for a repo.',
        params: { owner: '', repo: '', state: 'optional open|closed|all', sort: 'optional' },
      },
      {
        operation: 'getPullRequest',
        kind: 'changes',
        description: "One pull request's detail (title, description, review state).",
        params: { owner: '', repo: '', number: 'PR number' },
      },
      {
        operation: 'diffCommit',
        kind: 'changes',
        description: 'File-level, line-level diff for one commit (or a PR merge commit).',
        params: { owner: '', repo: '', ref: 'commit SHA' },
      },
      {
        operation: 'getBlame',
        kind: 'changes',
        description: "Commit/author attribution for a file's lines, via GraphQL (REST has no blame endpoint).",
        params: { owner: '', repo: '', path: '', ref: 'optional commit SHA or branch, default HEAD' },
      },
      {
        operation: 'correlateDeploy',
        kind: 'changes',
        description:
          'Commits/PRs between two deploy markers. Accepts explicit SHAs, or timestamps resolved to ' +
          "SHAs via listCommits on the repo's default branch first.",
        params: {
          owner: '',
          repo: '',
          fromSha: 'optional',
          toSha: 'optional',
          fromTimestamp: 'optional ISO8601, used when fromSha is absent',
          toTimestamp: 'optional ISO8601, used when toSha is absent',
        },
      },
      {
        // Feature 20260818-202035 (US5, T031): enumerate what repositories
        // this installation actually has access to — the starting point the
        // automatic repo→service mapping pass (github-repo-mapping.service.ts)
        // needs, which none of the operations above provide (all require an
        // owner+repo already known). Backed by the SAME GitHub endpoint
        // (`GET /installation/repositories`) `github-adapter.ts`'s own
        // connection-verify step already calls successfully — not new API
        // integration risk, just a new operation exposing it generically.
        operation: 'listInstallationRepositories',
        kind: 'changes',
        description: "This GitHub App installation's accessible repositories (paginated by GitHub, up to 100 per call).",
        params: { page: 'optional, default 1' },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'searchCode':
        return this.searchCode(params);
      case 'getFileContents':
        return this.githubFetch(
          `/repos/${enc(params.owner)}/${enc(params.repo)}/contents/${String(params.path ?? '')}${
            params.ref ? `?ref=${enc(params.ref)}` : ''
          }`,
        );
      case 'listCommits':
        return this.githubFetch(`/repos/${enc(params.owner)}/${enc(params.repo)}/commits${this.query(params, ['path', 'since', 'until', 'sha'])}`);
      case 'listPullRequests':
        return this.githubFetch(`/repos/${enc(params.owner)}/${enc(params.repo)}/pulls${this.query(params, ['state', 'sort'])}`);
      case 'getPullRequest':
        return this.githubFetch(`/repos/${enc(params.owner)}/${enc(params.repo)}/pulls/${enc(params.number)}`);
      case 'diffCommit':
        return this.githubFetch(`/repos/${enc(params.owner)}/${enc(params.repo)}/commits/${enc(params.ref)}`);
      case 'correlateDeploy':
        return this.correlateDeploy(params);
      case 'getBlame':
        return this.getBlame(params);
      case 'listInstallationRepositories':
        return this.githubFetch(`/installation/repositories?per_page=100${params.page ? `&page=${enc(params.page)}` : ''}`);
      default:
        throw new Error(`Unknown github operation: ${operation}`);
    }
  }

  private query(params: Record<string, unknown>, keys: readonly string[]): string {
    const qs = new URLSearchParams();
    for (const key of keys) {
      if (params[key] != null && params[key] !== '') qs.set(key, String(params[key]));
    }
    const s = qs.toString();
    return s ? `?${s}` : '';
  }

  private async searchCode(params: Record<string, unknown>): Promise<unknown> {
    const owner = params.owner ? String(params.owner) : undefined;
    const repo = params.repo ? String(params.repo) : undefined;
    const qualifier = owner && repo ? `repo:${owner}/${repo}` : owner ? `org:${owner}` : '';
    const q = `${String(params.query ?? '')} ${qualifier}`.trim();
    return this.githubFetch(`/search/code?q=${enc(q)}`);
  }

  private async correlateDeploy(params: Record<string, unknown>): Promise<unknown> {
    const owner = String(params.owner ?? '');
    const repo = String(params.repo ?? '');
    let fromSha = params.fromSha ? String(params.fromSha) : undefined;
    let toSha = params.toSha ? String(params.toSha) : undefined;

    if (!fromSha || !toSha) {
      const windowParams: Record<string, unknown> = {};
      if (params.fromTimestamp) windowParams.since = params.fromTimestamp;
      if (params.toTimestamp) windowParams.until = params.toTimestamp;
      const commits = (await this.githubFetch(
        `/repos/${enc(owner)}/${enc(repo)}/commits${this.query(windowParams, ['since', 'until'])}`,
      )) as Array<{ sha: string }>;
      // GitHub returns commits newest-first: the first element is the later
      // (`toSha`) end of the window, the last is the earlier (`fromSha`) end.
      if (!toSha) toSha = commits[0]?.sha;
      if (!fromSha) fromSha = commits[commits.length - 1]?.sha;
      if (!fromSha || !toSha) {
        throw new Error('correlateDeploy: could not resolve commits for the given window — no commits in range');
      }
    }
    return this.githubFetch(`/repos/${enc(owner)}/${enc(repo)}/compare/${enc(fromSha)}...${enc(toSha)}`);
  }

  private async getBlame(params: Record<string, unknown>): Promise<unknown> {
    const owner = String(params.owner ?? '');
    const repo = String(params.repo ?? '');
    const path = String(params.path ?? '');
    const ref = params.ref ? String(params.ref) : 'HEAD';
    const query = `query($owner:String!,$repo:String!,$ref:String!,$path:String!){
      repository(owner:$owner,name:$repo){
        object(expression:$ref){
          ... on Commit {
            blame(path:$path){
              ranges { startingLine endingLine age commit { oid message committedDate author { name email } } }
            }
          }
        }
      }
    }`;
    const headers = await this.authHeaders();
    const r = await this.fetchImpl(GITHUB_GRAPHQL_URL, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { owner, repo, ref, path } }),
    });
    if (!r.ok) {
      throw new Error(`GitHub GraphQL HTTP ${r.status}`);
    }
    const body = (await r.json()) as { data?: unknown; errors?: unknown };
    if (body.errors) {
      throw new Error(`GitHub GraphQL error: ${JSON.stringify(body.errors)}`);
    }
    return body.data;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const token = await this.config.getInstallationToken();
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  private async githubFetch(path: string): Promise<unknown> {
    const headers = await this.authHeaders();
    const r = await this.fetchImpl(`${GITHUB_API_BASE}${path}`, { headers });
    if (!r.ok) {
      const rateLimit = this.rateLimitDetail(r);
      throw new Error(
        rateLimit
          ? `GitHub rate limited (HTTP ${r.status}) for ${path}: ${rateLimit}`
          : `GitHub API HTTP ${r.status} for ${path}`,
      );
    }
    return r.json();
  }

  /** Research D12: surface rate-limit state distinctly so a caller can wait
   * rather than retry into the same limit — folded into the thrown error's
   * message, which `PluginRegistry.invoke()` carries into `RawResult.error`
   * verbatim (the platform-wide graceful-degradation envelope every plugin
   * already gets — see `contracts/signals-query.md`). */
  private rateLimitDetail(r: Response): string | undefined {
    const remaining = r.headers.get('x-ratelimit-remaining');
    const reset = r.headers.get('x-ratelimit-reset');
    const retryAfter = r.headers.get('retry-after');
    if (remaining !== '0' && !retryAfter) return undefined;
    const resetAt = reset ? new Date(Number(reset) * 1000).toISOString() : undefined;
    return [
      remaining != null ? `remaining=${remaining}` : undefined,
      resetAt ? `resetAt=${resetAt}` : undefined,
      retryAfter ? `retryAfter=${retryAfter}s` : undefined,
    ]
      .filter(Boolean)
      .join(' ');
  }
}
