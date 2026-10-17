// jira-adapter.contract-spec.ts: specs/20261017-120818-jira-follow-ups (T005),
// against contracts/jira-mock.md with an injected fetch. No network.
import { createJiraClient, JiraIntegrationAdapter, normaliseJiraSiteUrl, readJiraConfig, toAdf } from '../src';

type Call = { url: string; init?: RequestInit };

function fakeFetch(routes: (url: string, init?: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const r = routes(url, init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as typeof fetch;
  return { f, calls };
}

const CONFIG = { siteUrl: 'https://acme.atlassian.net', email: 'ops@acme.test', apiToken: 'tok-123', projectKey: 'OPS' };
const AUTH = `Basic ${Buffer.from('ops@acme.test:tok-123').toString('base64')}`;

describe('JiraIntegrationAdapter', () => {
  const adapter = new JiraIntegrationAdapter();

  it('declares ticketing, a docs path and a wizard schema with a secret token', () => {
    expect(adapter.id).toBe('jira');
    expect(adapter.capabilities).toEqual(['ticketing']);
    expect(adapter.docsPath).toBe('integrations/jira');
    const byKey = Object.fromEntries(adapter.configSchema.fields.map((f) => [f.key, f]));
    expect(byKey['apiToken'].type).toBe('secret');
    expect(byKey['siteUrl'].type).toBe('url');
    expect(byKey['writeEnabled'].type).toBe('boolean');
  });

  it('verify: GET /myself then the project, with basic auth', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: {} }));
    const r = await adapter.verify(CONFIG, { tenantId: 't', fetchImpl: f });
    expect(r).toMatchObject({ ok: true, status: 'connected' });
    expect(calls.map((c) => c.url)).toEqual(['https://acme.atlassian.net/rest/api/3/myself', 'https://acme.atlassian.net/rest/api/3/project/OPS']);
    expect((calls[0].init?.headers as Record<string, string>)['authorization']).toBe(AUTH);
  });

  it('verify fails on a refused credential and on an unknown project', async () => {
    const refused = fakeFetch(() => ({ status: 401 }));
    expect((await adapter.verify(CONFIG, { tenantId: 't', fetchImpl: refused.f })).status).toBe('failed');
    const noProject = fakeFetch((url) => ({ status: url.endsWith('/myself') ? 200 : 404 }));
    const r = await adapter.verify(CONFIG, { tenantId: 't', fetchImpl: noProject.f });
    expect(r).toMatchObject({ ok: false, status: 'failed' });
    expect(r.detail).toContain('OPS');
  });

  it('verify refuses a site URL with a path or query, before any call', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200 }));
    for (const siteUrl of ['https://acme.atlassian.net/jira', 'https://acme.atlassian.net/?x=1', 'not a url', 'ftp://acme.net']) {
      expect((await adapter.verify({ ...CONFIG, siteUrl }, { tenantId: 't', fetchImpl: f })).status).toBe('failed');
    }
    expect(calls).toHaveLength(0);
  });

  it('validateReferences refuses only a definitive 404', async () => {
    expect(await adapter.validateReferences(CONFIG, { tenantId: 't', fetchImpl: fakeFetch(() => ({ status: 404 })).f })).toContain('OPS');
    expect(await adapter.validateReferences(CONFIG, { tenantId: 't', fetchImpl: fakeFetch(() => ({ status: 503 })).f })).toBeUndefined();
    expect(await adapter.validateReferences(CONFIG, { tenantId: 't', fetchImpl: fakeFetch(() => ({ status: 200 })).f })).toBeUndefined();
    const throwing = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    expect(await adapter.validateReferences(CONFIG, { tenantId: 't', fetchImpl: throwing })).toBeUndefined();
  });
});

describe('readJiraConfig / normaliseJiraSiteUrl', () => {
  it('normalises to the origin and defaults the issue type; writes default off', () => {
    const r = readJiraConfig({ ...CONFIG, siteUrl: 'https://acme.atlassian.net/' });
    expect(r).toEqual({ ok: true, config: { ...CONFIG, siteUrl: 'https://acme.atlassian.net', issueType: 'Task', writeEnabled: false } });
    expect(readJiraConfig({ ...CONFIG, writeEnabled: 'true' })).toMatchObject({ config: { writeEnabled: true } });
  });
  it('refuses a lower-case project key', () => {
    expect(readJiraConfig({ ...CONFIG, projectKey: 'ops' }).ok).toBe(false);
  });
  it('refuses credentials embedded in the URL', () => {
    expect(normaliseJiraSiteUrl('https://u:p@acme.atlassian.net').ok).toBe(false);
  });
});

describe('createJiraClient', () => {
  const base = { siteUrl: 'https://acme.atlassian.net', email: 'ops@acme.test', apiToken: 'tok-123', issueType: 'Task' };

  it('createIssue posts the documented fields with an ADF description and labels', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 201, body: { id: '10001', key: 'OPS-1', self: 'https://x/rest/api/3/issue/10001' } }));
    const r = await createJiraClient(base, f).createIssue({
      projectKey: 'OPS',
      summary: 'Add an alarm',
      paragraphs: ['Add an alarm', 'Owner: Ravi'],
      link: { text: 'Incident: Acme 4', href: 'https://app/o/acme/incidents/i1' },
      labels: ['landfall-fu-abc'],
    });
    expect(r).toEqual({ ok: true, key: 'OPS-1' });
    expect(calls[0].url).toBe('https://acme.atlassian.net/rest/api/3/issue');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      fields: {
        project: { key: 'OPS' },
        summary: 'Add an alarm',
        issuetype: { name: 'Task' },
        labels: ['landfall-fu-abc'],
        description: {
          type: 'doc',
          version: 1,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Add an alarm' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Owner: Ravi' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Incident: Acme 4', marks: [{ type: 'link', attrs: { href: 'https://app/o/acme/incidents/i1' } }] }] },
          ],
        },
      },
    });
  });

  it('createIssue reports an HTTP failure and a missing key', async () => {
    expect(await createJiraClient(base, fakeFetch(() => ({ status: 400, body: { errors: { summary: 'x' } } })).f).createIssue({ projectKey: 'OPS', summary: 's', paragraphs: [], labels: [] })).toEqual({
      ok: false,
      error: 'Jira HTTP 400',
    });
    expect((await createJiraClient(base, fakeFetch(() => ({ status: 201, body: {} })).f).createIssue({ projectKey: 'OPS', summary: 's', paragraphs: [], labels: [] })).ok).toBe(false);
  });

  it('searchByLabel queries the label with JQL and returns valid keys only', async () => {
    const { f, calls } = fakeFetch(() => ({
      status: 200,
      body: { issues: [{ key: 'OPS-9', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } }, { key: 'bad key' }] },
    }));
    const r = await createJiraClient(base, f).searchByLabel('landfall-fu-abc');
    expect(r).toEqual({ ok: true, issues: [{ key: 'OPS-9', statusName: 'To Do', statusCategory: 'new' }] });
    expect(calls[0].url).toBe('https://acme.atlassian.net/rest/api/3/search/jql?jql=labels%3D%22landfall-fu-abc%22&fields=status');
  });

  it('getIssueStatus reads the name and category; reports 404, 401 and 429 with Retry-After', async () => {
    const ok = fakeFetch(() => ({ status: 200, body: { key: 'OPS-1', fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } } }));
    expect(await createJiraClient(base, ok.f).getIssueStatus('OPS-1')).toEqual({ ok: true, statusName: 'In Progress', statusCategory: 'indeterminate' });
    expect(ok.calls[0].url).toBe('https://acme.atlassian.net/rest/api/3/issue/OPS-1?fields=status');
    expect(await createJiraClient(base, fakeFetch(() => ({ status: 404 })).f).getIssueStatus('OPS-1')).toMatchObject({ ok: false, httpStatus: 404 });
    expect(await createJiraClient(base, fakeFetch(() => ({ status: 401 })).f).getIssueStatus('OPS-1')).toMatchObject({ ok: false, httpStatus: 401 });
    expect(await createJiraClient(base, fakeFetch(() => ({ status: 429, headers: { 'retry-after': '30' } })).f).getIssueStatus('OPS-1')).toMatchObject({
      ok: false,
      httpStatus: 429,
      retryAfterSeconds: 30,
    });
  });

  it('getIssueStatus never calls out for a key that is not a Jira key', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200 }));
    expect((await createJiraClient(base, f).getIssueStatus('../../admin')).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('toAdf without a link is paragraphs only', () => {
    expect(toAdf(['a'])).toEqual({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] });
  });
});
