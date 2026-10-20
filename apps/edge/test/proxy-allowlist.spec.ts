// proxy-allowlist.spec.ts — the generator spec for `api.request`'s allow-list
// (specs/20260914-090029-edge-desktop-parity, T029; transport-seam §3).
//
// ⚠️ THE ALLOW-LIST IS DERIVED FROM THE LIB, AND THIS IS WHAT KEEPS IT SO.
// Every exported function in `libs/warroom-ui/src/api/*.ts` is called with
// placeholder arguments against a host whose transport RECORDS `(method,
// path)` and answers nothing. Each recorded call must match exactly one row;
// a new api function without a row fails here with its name, and so does a
// row two functions collide on. A function that never reaches the transport
// (a pure helper) records nothing and is fine.
//
// And the negative half (FR-035, analysis finding C3): no row can ever match
// an approval, an execution, a permit, or anything under `/remediation/` —
// the one thing the constitution says an agent-reachable surface must not do.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { __resetWarRoomHostForTests, configureWarRoomUi } from '../../../libs/warroom-ui/src/host';
import { matchProxyRow, PROXY_ALLOWLIST } from '../src/daemon/ipc/proxy-allowlist';
import { parseProxyPath } from '../src/daemon/ipc/proxy-verbs';
import { encodePagePath } from '../../../libs/org-ui/src/api/vault';

const API_DIRS = [
  join(__dirname, '..', '..', '..', 'libs', 'warroom-ui', 'src', 'api'),
  // The organization surface's modules (specs/20260914-090029-edge-desktop-parity, T077).
  join(__dirname, '..', '..', '..', 'libs', 'org-ui', 'src', 'api'),
];
const ORIGIN = 'https://landfall-edge.invalid';

/** Placeholder arguments: a slug, an incident id, then a generic string —
 * enough to reach `request()`. The one function whose FIRST argument is a
 * server-derived path rather than a slug gets a realistic one. */
const FIRST_ARG_OVERRIDES: Record<string, string> = {
  'src/api/warroom.ts:fetchArtifactBlob': '/o/acme/incidents/inc-1/artifacts/a1/open',
};

/** Functions the daemon deliberately does NOT proxy, with the reason. The
 * spec asserts each has NO row — an omission here is a decision, never a
 * gap somebody fills later in good faith. */
const NOT_PROXIED: Record<string, string> = {
  'src/api/buzz.ts:approveBuzz': 'an approval (FR-035) — the web approves a Buzz connection, never a panel',
  'src/api/tenant-idp.ts:discoverIdp': 'the sign-in flow: the daemon signs in, the panel never authenticates',
  'src/api/tenant-idp.ts:cliHandoff': 'the sign-in flow: the daemon runs the handoff itself',
  'src/api/invitations.ts:acceptInvitation': 'a sign-up flow reached from an email link, on the web',
  'src/api/billing.ts:changePlan': 'billing writes stay on the web (no-billing-work directive)',
  'src/api/billing.ts:createPortalSession': 'the payment portal stays on the web (no-billing-work directive)',
  'src/api/demo.ts:confirmDemoLocalstack': "the guided demo's LocalStack check is the web wizard's own browser probe; the panel has no wizard",
};
function placeholder(fn: string, index: number): unknown {
  if (index === 0 && FIRST_ARG_OVERRIDES[fn]) return FIRST_ARG_OVERRIDES[fn];
  return index === 0 ? 'acme' : index === 1 ? 'inc-1' : 'x';
}

/** `RegExp.source` re-escapes `/`; compare on the unescaped form. */
const sourceOf = (r: RegExp): string => r.source.replace(/\\\//g, '/');

describe('proxy allow-list — generated from libs/warroom-ui/src/api (transport-seam §3)', () => {
  const recorded: Array<{ fn: string; method: string; path: string }> = [];

  beforeAll(async () => {
    configureWarRoomUi({
      apiBase: ORIGIN,
      getAccessToken: () => null,
      href: {
        org: () => '/',
        warroom: () => '/',
        postmortem: () => '/',
        comms: () => '/',
        status: () => '/',
        context: () => '/',
      },
      transport: {
        request: async (url, init) => {
          const path = url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url;
          recorded.push({ fn: current, method: init.method, path });
          return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        },
        realtime: () => {
          throw new Error('not exercised here');
        },
      },
    });

    const files = API_DIRS.flatMap((dir) =>
      readdirSync(dir)
        .filter((f) => /^[a-zA-Z-]+\.ts$/.test(f) && !/\.(test|spec)\.ts$/.test(f) && f !== 'client.ts' && f !== 'index.ts')
        .map((f) => join(dir, f)),
    );
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(file) as Record<string, unknown>;
      for (const [name, value] of Object.entries(mod)) {
        if (typeof value !== 'function') continue;
        current = `${file.split('/').slice(-3).join('/')}:${name}`;
        const args = Array.from({ length: (value as { length: number }).length }, (_, i) => placeholder(current, i));
        try {
          const out = (value as (...a: unknown[]) => unknown)(...args);
          if (out && typeof (out as Promise<unknown>).then === 'function') await (out as Promise<unknown>).catch(() => undefined);
        } catch {
          // A helper that validates its arguments and throws before any
          // request is not a network site; nothing to record.
        }
      }
    }
  });
  let current = '';

  afterAll(() => __resetWarRoomHostForTests());

  it('recorded a real number of calls', () => {
    expect(recorded.length).toBeGreaterThan(40);
  });

  it('every recorded (method, path) matches exactly one row', () => {
    const misses: string[] = [];
    const doubles: string[] = [];
    for (const call of recorded) {
      if (NOT_PROXIED[call.fn]) continue;
      const parsed = parseProxyPath(call.path);
      if (!parsed) {
        misses.push(`${call.fn} → ${call.method} ${call.path} (unparseable)`);
        continue;
      }
      const rows = PROXY_ALLOWLIST.filter((r) => r.method === call.method && r.pattern.test(parsed.pathname));
      if (rows.length === 0) misses.push(`${call.fn} → ${call.method} ${parsed.pathname}`);
      if (rows.length > 1) doubles.push(`${call.fn} → ${call.method} ${parsed.pathname} matches ${rows.length}`);
    }
    expect(misses).toEqual([]);
    expect(doubles).toEqual([]);
  });

  it('the deliberately-unproxied functions have no row', () => {
    for (const fn of Object.keys(NOT_PROXIED)) {
      const calls = recorded.filter((c) => c.fn === fn);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        const parsed = parseProxyPath(call.path);
        expect(parsed && matchProxyRow(call.method, parsed.pathname)).toBeFalsy();
      }
    }
  });

  it('every row is reached by at least one lib function (no dead rows)', () => {
    const dead = PROXY_ALLOWLIST.filter(
      (row) =>
        !recorded.some((c) => {
          const parsed = parseProxyPath(c.path);
          return parsed && c.method === row.method && row.pattern.test(parsed.pathname);
        }),
    ).map((r) => `${r.method} ${sourceOf(r.pattern)} (${r.source})`);
    expect(dead).toEqual([]);
  });

  it('no row can match an approval, an execution, a permit, or a remediation route (FR-035)', () => {
    const probes = [
      '/o/acme/incidents/inc-1/remediation/r1/approve',
      '/o/acme/incidents/inc-1/remediations/r1/execute',
      '/o/acme/incidents/inc-1/approve',
      '/o/acme/incidents/inc-1/permit',
      '/o/acme/incidents/inc-1/actions/a1/execute',
      '/o/acme/remediation/r1',
    ];
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      for (const probe of probes) expect(matchProxyRow(method, probe)).toBeUndefined();
    }
    for (const row of PROXY_ALLOWLIST) {
      const src = sourceOf(row.pattern);
      expect(src).not.toMatch(/execute|permit|remediation/);
      // The ONE approval in the product is the comms gate — a human approving
      // a drafted stakeholder message before it is sent (constitution v2.0.0).
      // Nothing else may carry the word.
      if (/approve/.test(src)) expect(src).toContain('/comms/messages/');
    }
  });

  it('the incident memory vault is three reads and no write (contracts/vault.md section 3)', () => {
    for (const tail of ['tree', 'page', 'archive']) {
      const pathname = `/o/acme/memory/vault/${tail}`;
      const row = matchProxyRow('GET', pathname);
      expect(row?.source).toBe('vault.ts');
      // Incident memory belongs to the organization: a guest joined by link is refused locally.
      expect(row?.guest).toBe('401');
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) expect(matchProxyRow(method, pathname)).toBeUndefined();
    }
    // A page's path is a query parameter, never a path segment.
    expect(matchProxyRow('GET', '/o/acme/memory/vault/page/lessons/x.md')).toBeUndefined();
    // A title may hold dots in a row; the client writes them so the path-shape rule (no `..`) still lets the page through.
    const dotted = `/o/acme/memory/vault/page?path=${encodePagePath('lessons/Retries... then nothing.md')}`;
    expect(parseProxyPath(dotted)?.query.get('path')).toBe('lessons/Retries... then nothing.md');
    expect(parseProxyPath('/o/acme/memory/vault/page?path=lessons/Retries...%20then.md')).toBeUndefined();
    // The fourth call asks the existing assistants route whether the connector is on; it has its own row.
    expect(recorded.filter((c) => c.fn.startsWith('src/api/vault.ts:')).map((c) => `${c.method} ${c.path}`).sort()).toEqual([
      'GET /me/assistants',
      'GET /o/acme/memory/vault/archive',
      'GET /o/acme/memory/vault/page?path=inc-1',
      'GET /o/acme/memory/vault/tree',
    ]);
  });

  it('the guest column is closed: every org-only row is marked, every incident row is guest-ok', () => {
    for (const row of PROXY_ALLOWLIST) {
      // Org-scoped rows and the comms/document reads under an incident that
      // belong to the org surface (`comms.ts`) need the org session.
      const orgScoped = !sourceOf(row.pattern).includes('/incidents/') || row.source === 'comms.ts';
      if (orgScoped) expect(row.guest).not.toBe('ok');
      if (sourceOf(row.pattern).endsWith('/admit$')) expect(row.guest).toBe('403');
    }
  });

  it('the only mirror-served row is the incident event read', () => {
    expect(PROXY_ALLOWLIST.filter((r) => r.mirror).map((r) => `${r.method} ${sourceOf(r.pattern)}`)).toEqual([
      'GET ^/o/[^/]+/incidents/[^/]+/events$',
    ]);
  });
});
