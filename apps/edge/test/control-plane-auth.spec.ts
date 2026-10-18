// control-plane-auth.spec.ts — Landfall Edge T031 (and T032's recorded
// decision).
//
// The load-bearing assertion in this file is a NEGATIVE one: THE DAEMON DOES NOT
// BIND A LOOPBACK LISTENER. That is not a stylistic preference — this
// organization built one, shipped it, patched it three times in one day, and
// removed it. `external/landfall-cli`'s `internal/auth/login.go` header at pin
// `6d8c3ba` records the cause: *"WebKit refuses to even ATTEMPT an https: page's
// fetch() to any http: target, loopback or not. No hostname choice fixes a
// categorical block."* An implementer who has not read that file would reach for
// RFC 8252 §7.3 and rebuild it, so the refusal is asserted here and the reason
// is cited in the module it guards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CLI_SUBMODULE_PATH, assertCliSubmoduleReady } from './setup/require-cli-submodule';
import {
  EDGE_SESSION_TTL_HOURS,
  HANDOFF_CLIENT,
  HANDOFF_DEADLINE_MS,
  HANDOFF_POLL_INTERVAL_MS,
  SignInAbortedError,
  SignInTimeoutError,
  handoffUrl,
  newHandoffNonce,
  signIn,
} from '../src/daemon/control-plane/auth';

const AUTH_SOURCE = readFileSync(
  join(__dirname, '..', 'src', 'daemon', 'control-plane', 'auth.ts'),
  'utf8',
);

/** The same source with comment markers and line wrapping flattened, so a
 * citation assertion is about the WORDS rather than about where the file
 * happens to wrap. A quoted sentence that fails because a comment reflowed is a
 * test that trains people to delete it. */
const AUTH_PROSE = AUTH_SOURCE.replace(/^\s*\/\/\s?/gm, '').replace(/\s+/g, ' ');

describe('the sign-in flow is the SHIPPED browser handoff, not a loopback listener', () => {
  it('binds nothing, anywhere', () => {
    // A grep, deliberately: the absence of a listener is not observable by
    // calling the module, and an assertion about an absence has to be written
    // down or it decays into a comment nobody re-checks.
    expect(AUTH_SOURCE).not.toMatch(/createServer|\.listen\(/);
    expect(AUTH_SOURCE).not.toContain('127.0.0.1');
    expect(AUTH_SOURCE).not.toContain('localhost');
    expect(AUTH_SOURCE).not.toContain('node:http');
  });

  it('cites the removal in the module, so the next implementer finds the reason', () => {
    expect(AUTH_PROSE).toContain('login.go');
    expect(AUTH_PROSE).toContain('Private Network Access');
    expect(AUTH_PROSE).toContain('No hostname choice fixes a categorical block');
  });

  it('and the CLI it cites really did remove it — verified against the pin, not quoted', () => {
    // A citation that nobody checks is a citation that goes stale. This reads
    // the shipped Go at the pin the fixture set is anchored to.
    assertCliSubmoduleReady();
    const loginGo = readFileSync(join(CLI_SUBMODULE_PATH, 'internal', 'auth', 'login.go'), 'utf8')
      .replace(/^\s*\/\/\s?/gm, '')
      .replace(/\s+/g, ' ');
    expect(loginGo).toContain('This used to bind a loopback HTTP server');
    expect(loginGo).toContain('No hostname choice fixes a categorical block');
  });

  it('uses the shipped endpoint pair and modifies nothing in the CLI', () => {
    expect(AUTH_SOURCE).toContain('/cli-auth?nonce=');
    expect(AUTH_SOURCE).toContain('/auth/cli-handoff/poll');
  });
});

describe('the handoff URL and nonce', () => {
  it('carries the nonce and tolerates a trailing slash on the base', () => {
    expect(handoffUrl('https://app.example.com', 'abc')).toBe(
      'https://app.example.com/cli-auth?nonce=abc&client=edge',
    );
    expect(handoffUrl('https://app.example.com/', 'abc')).toBe(
      'https://app.example.com/cli-auth?nonce=abc&client=edge',
    );
  });

  it('says it is Landfall Edge, so the page and the audit log do not call it the command line', () => {
    // A label only: the web page reads it for wording and core-api for the audit
    // row, and neither uses it to decide anything about the session.
    expect(new URL(handoffUrl('https://app.example.com', 'abc')).searchParams.get('client')).toBe('edge');
    expect(HANDOFF_CLIENT).toBe('edge');
  });

  it('escapes the nonce rather than trusting its alphabet', () => {
    expect(handoffUrl('https://a.example', 'a+b/c=')).toContain('nonce=a%2Bb%2Fc%3D');
  });

  it('generates an unguessable nonce, not a counter', () => {
    // It is a correlator, but a GUESSABLE correlator would let somebody else's
    // poll redeem this grant.
    const a = newHandoffNonce();
    const b = newHandoffNonce();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('polling follows the CLI proven timeouts', () => {
  it('keeps the 5-minute deadline and the ~1.5s interval', () => {
    // The interval is NOT a taste decision: it is what keeps a whole team
    // signing in behind one office NAT under the endpoint's per-IP rate limit.
    // A tighter loop turns "everyone joins the war room at once" into "everyone
    // is rate-limited at once", during an incident.
    expect(HANDOFF_DEADLINE_MS).toBe(5 * 60 * 1000);
    expect(HANDOFF_POLL_INTERVAL_MS).toBe(1_500);
  });

  it('returns the session as soon as the grant is redeemable', async () => {
    let calls = 0;
    const session = await signIn({
      webBase: 'https://app.example.com',
      apiBase: 'https://api.example.com',
      openBrowser: () => undefined,
      sleep: async () => undefined,
      fetchImpl: (async () => {
        calls += 1;
        if (calls < 3) return { ok: false, status: 404 } as Response;
        return {
          ok: true,
          json: async () => ({ accessToken: 'at', refreshToken: 'rt' }),
        } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    expect(session).toEqual({ accessToken: 'at', refreshToken: 'rt' });
    expect(calls).toBe(3);
  });

  it('RETRIES a network failure rather than giving up', async () => {
    // The daemon is a long-lived process on a laptop that changes networks. A
    // transient failure inside the five-minute window is expected, not
    // exceptional, and a sign-in that aborted on the first blip would be
    // unusable on a train.
    let calls = 0;
    const session = await signIn({
      webBase: 'https://app.example.com',
      apiBase: 'https://api.example.com',
      openBrowser: () => undefined,
      sleep: async () => undefined,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) throw new Error('ECONNREFUSED');
        if (calls === 2) return { ok: false, status: 502 } as Response;
        return { ok: true, json: async () => ({ accessToken: 'at' }) } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    expect(session.accessToken).toBe('at');
    expect(calls).toBe(3);
  });

  it('gives up at the deadline with a NAMED error', async () => {
    let clock = 0;
    await expect(
      signIn({
        webBase: 'https://app.example.com',
        apiBase: 'https://api.example.com',
        openBrowser: () => undefined,
        now: () => clock,
        sleep: async () => {
          clock += 10_000;
        },
        fetchImpl: (async () => ({ ok: false, status: 404 }) as Response) as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(SignInTimeoutError);
  });

  it('stops immediately when the caller aborts', async () => {
    // Without this, a cancelled sign-in keeps polling for five minutes — and a
    // daemon shutting down would hold a request open past its own exit.
    const controller = new AbortController();
    const promise = signIn({
      webBase: 'https://app.example.com',
      apiBase: 'https://api.example.com',
      openBrowser: () => controller.abort(),
      sleep: async () => undefined,
      signal: controller.signal,
      fetchImpl: (async () => ({ ok: false, status: 404 }) as Response) as unknown as typeof fetch,
    });
    await expect(promise).rejects.toBeInstanceOf(SignInAbortedError);
  });

  it('opens the browser exactly once, before polling starts', async () => {
    const opened: string[] = [];
    await signIn({
      webBase: 'https://app.example.com',
      apiBase: 'https://api.example.com',
      openBrowser: (url) => {
        opened.push(url);
      },
      sleep: async () => undefined,
      fetchImpl: (async () =>
        ({ ok: true, json: async () => ({ accessToken: 'at' }) }) as unknown as Response) as unknown as typeof fetch,
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain('/cli-auth?nonce=');
  });
});

describe('the poll names the client too', () => {
  it('sends the nonce and client "edge" in the poll body', async () => {
    const bodies: unknown[] = [];
    await signIn({
      webBase: 'https://app.example.com',
      apiBase: 'https://api.example.com',
      openBrowser: () => undefined,
      sleep: async () => undefined,
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ accessToken: 'at' }) } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({ nonce: expect.any(String), client: 'edge' });
  });
});

describe('T032 — the 8-hour TTL, decided rather than left open', () => {
  it('keeps the SHIPPED TTL and does not mint a new token family', () => {
    // `contracts/control-plane.md` §1's confirm-before-build item. The decision
    // is KEEP 8 HOURS and make expiry visible and recoverable: the credential is
    // shared with the CLI and the web edge surface, the failure it was raised
    // against is a laptop that slept rather than a long incident, and a longer
    // TTL only enlarges the window a stolen token is useful in.
    expect(EDGE_SESSION_TTL_HOURS).toBe(8);
  });

  it('records the decision beside the constant, so the next reader finds an answer', () => {
    // The point of T032 was to RECORD a decision either way. A constant with no
    // reasoning would leave the question open in a different place.
    expect(AUTH_PROSE).toContain('T032');
    expect(AUTH_PROSE).toContain('KEEP 8 HOURS FOR v1');
    expect(AUTH_PROSE).toContain('never a new token family');
  });
});
