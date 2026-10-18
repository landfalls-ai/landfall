// auth.ts — desktop sign-in for the Edge daemon (Landfall Edge T031;
// `contracts/control-plane.md` §1).
//
// ⚠️ DO NOT BUILD A LOOPBACK LISTENER. THIS ORGANIZATION ALREADY DID, AND
// REMOVED IT. `external/landfall-cli`'s `internal/auth/login.go` header, at pin
// `6d8c3ba`, records why verbatim: *"This used to bind a loopback HTTP server
// and have the BROWSER push the finished session to it. That mechanism needed
// three separate patches in one day and was still broken: Chrome's Private
// Network Access policy silently failed the push without an extra preflight
// header; Safari refused it regardless; and the actual cause … was that WebKit
// refuses to even ATTEMPT an https: page's fetch() to any http: target, loopback
// or not. No hostname choice fixes a categorical block."*
//
// An earlier draft of `contracts/control-plane.md` cited "the RFC 8252 §7.3
// loopback redirect already recorded in EDGE_AGENT_INTEGRATION.md §5.2.1", and
// that citation was wrong twice over: §5.2.1's loopback rule is the HOSTED MCP
// GATEWAY's RFC 7591 dynamic-registration redirect policy — the `aud:
// landfall-mcp` family the same section rejects eight lines below as the wrong
// credential class by design. Reusing that family's redirect rule while
// rejecting the family is incoherent.
//
// WHAT IS ACTUALLY BUILT: the SHIPPED browser-handoff + outbound-poll flow, with
// Edge as a second client of an existing endpoint pair. NOTHING IN THE CLI IS
// MODIFIED.
//
//   1. open `<web>/cli-auth?nonce=…&client=edge` in the user's browser; they
//      authenticate through whatever branch their org already uses (native, OIDC);
//   2. the browser POSTs `/auth/cli-handoff`, which mints AND STORES a
//      redeemable grant keyed by the nonce
//      (`apps/core-api/src/tenant-idp/cli-handoff-grant.service.ts` `store()`);
//   3. this process polls `POST /auth/cli-handoff/poll { nonce, client }` over
//      ordinary OUTBOUND HTTPS (`redeem()`).
//
// `client: 'edge'` is a label and nothing else. It makes the browser page say
// "Landfall Edge" instead of "the command line" and the audit log say "Signed in
// from Landfall Edge"; core-api allow-lists it and never reads it for an
// authorization decision (`apps/core-api/src/tenant-idp/cli-handoff-client.ts`).
//
// There is no cross-origin request left for CORS, mixed content or Private
// Network Access to govern, which is exactly why it works from a desktop
// process. It is also why the WS handshake needs no allow-list entry: a
// Node/Electron `socket.io-client` sends no `Origin`, and
// `apps/core-api/src/cors/cors-allow-list.ts:41` allows an absent one outright.
import { randomBytes } from 'node:crypto';

/**
 * The CLI's proven timeouts, reused rather than re-chosen.
 *
 * The poll interval in particular is NOT a taste decision: ~1.5 s is what keeps
 * a whole team signing in behind one office NAT under the endpoint's per-IP rate
 * limit. A tighter loop turns "everyone joins the war room at once" into
 * "everyone is rate-limited at once", during an incident.
 */
export const HANDOFF_DEADLINE_MS = 5 * 60 * 1000;
export const HANDOFF_POLL_INTERVAL_MS = 1_500;

/**
 * ⚠️ TTL, RECORDED RATHER THAN CHANGED — T032's confirm-before-build item.
 *
 * `contracts/control-plane.md` §1 asks whether the shipped 8-hour `aud:
 * landfall-edge` session suits a long incident with a Full-tier handoff.
 * DECISION: KEEP 8 HOURS FOR v1, AND MAKE EXPIRY VISIBLE AND RECOVERABLE RATHER
 * THAN LENGTHEN IT. Three reasons, in order.
 *
 *   1. The credential is the SAME one the CLI and the web edge surface already
 *      use. Changing its TTL changes it for every existing client, and
 *      "Landfall Edge needed longer sessions" is not a reason to widen a
 *      credential three other things depend on.
 *   2. 8 hours already exceeds the p99 incident. The failure this was raised
 *      against is not a long incident, it is a machine that SLEPT through one —
 *      and a longer TTL does not fix a laptop that was closed, it only enlarges
 *      the window a stolen token is useful in.
 *   3. What actually has to work is re-authentication that does not lose
 *      anything. It already does: the mirror is durable and encrypted, the
 *      outbound spool refuses rather than drops, and FR-004 requires reads keep
 *      working while disconnected. Re-signing-in resumes; it does not restart.
 *
 * IF THIS PROVES WRONG IN THE US6 PILOT, the change is a TTL/refresh decision on
 * an EXISTING service (`apps/core-api/src/edge/edge-share.service.ts`) — never a
 * new mechanism and never a new token family. Recorded here, beside the
 * constant, so the next person to ask finds the answer rather than the question.
 */
export const EDGE_SESSION_TTL_HOURS = 8;

/** What Edge calls itself to the handoff, so the page and the audit log can name it. */
export const HANDOFF_CLIENT = 'edge';

/** Generated locally, sent to the browser in a URL, and used only to correlate
 * the poll with the grant. 32 bytes of `randomBytes`, URL-safe — it is a
 * correlator, but a guessable correlator would let somebody else's poll redeem
 * this grant. */
export function newHandoffNonce(): string {
  return randomBytes(32).toString('base64url');
}

export interface EdgeSession {
  accessToken: string;
  /** Present when the endpoint minted one (feature 114). Some session-issuing
   * branches deliberately omit it — see `tenant-auth.service.ts`. */
  refreshToken?: string;
  expiresAt?: string;
}

export interface SignInOptions {
  /** The web app's origin, e.g. `https://app.landfalls.ai`. */
  webBase: string;
  /** core-api's origin. */
  apiBase: string;
  /** Opens a URL in the user's default browser. Injected so the daemon (which
   * must not import `electron`) can be handed `open(1)` and the panel can be
   * handed `shell.openExternal`. */
  openBrowser: (url: string) => Promise<void> | void;
  /** Injected for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Injected for tests. */
  now?: () => number;
  /** Injected for tests, so a five-minute deadline is not a five-minute test. */
  sleep?: (ms: number) => Promise<void>;
  deadlineMs?: number;
  pollIntervalMs?: number;
  /** Aborts an in-flight sign-in (the user cancelled, the daemon is shutting
   * down). Without this, a cancelled sign-in keeps polling for five minutes. */
  signal?: AbortSignal;
}

export class SignInTimeoutError extends Error {
  constructor(deadlineMs: number) {
    super(`Sign-in was not completed within ${Math.round(deadlineMs / 1000)}s.`);
    this.name = 'SignInTimeoutError';
  }
}

export class SignInAbortedError extends Error {
  constructor() {
    super('Sign-in was cancelled.');
    this.name = 'SignInAbortedError';
  }
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The URL the browser is sent to. Exported so the panel can render it as a
 * copyable link when opening a browser fails (a headless daemon on a machine
 * with no default browser is a real state, and a sign-in that just hangs is
 * not an acceptable answer to it). */
export function handoffUrl(webBase: string, nonce: string): string {
  const base = webBase.replace(/\/+$/, '');
  return `${base}/cli-auth?nonce=${encodeURIComponent(nonce)}&client=${HANDOFF_CLIENT}`;
}

/**
 * Run the browser-handoff sign-in to completion.
 *
 * Polls until the grant is redeemable, the deadline passes, or the caller
 * aborts. A poll that fails with a network error is RETRIED rather than fatal:
 * the daemon is a long-lived process on a laptop that changes networks, and a
 * transient failure during the five-minute window is expected, not exceptional.
 * A poll that returns a non-200, non-404 status is also retried for the same
 * reason — only the deadline and an explicit abort end this loop.
 */
export async function signIn(options: SignInOptions): Promise<EdgeSession> {
  const {
    webBase,
    apiBase,
    openBrowser,
    fetchImpl = fetch,
    now = () => Date.now(),
    sleep = defaultSleep,
    deadlineMs = HANDOFF_DEADLINE_MS,
    pollIntervalMs = HANDOFF_POLL_INTERVAL_MS,
    signal,
  } = options;

  const nonce = newHandoffNonce();
  await openBrowser(handoffUrl(webBase, nonce));

  const started = now();
  const pollUrl = `${apiBase.replace(/\/+$/, '')}/auth/cli-handoff/poll`;

  for (;;) {
    if (signal?.aborted) throw new SignInAbortedError();
    if (now() - started >= deadlineMs) throw new SignInTimeoutError(deadlineMs);

    try {
      const res = await fetchImpl(pollUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nonce, client: HANDOFF_CLIENT }),
        ...(signal ? { signal } : {}),
      });
      if (res.ok) {
        const body = (await res.json()) as EdgeSession;
        if (body?.accessToken) return body;
      }
    } catch (error) {
      if (signal?.aborted) throw new SignInAbortedError();
      // Swallowed on purpose — see the doc comment. The deadline is the only
      // thing that ends this loop unsuccessfully.
      void error;
    }

    await sleep(pollIntervalMs);
  }
}
