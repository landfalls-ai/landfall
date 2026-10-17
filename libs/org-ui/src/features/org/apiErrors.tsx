// apiErrors.tsx — feature 048 (Problem D / task 8): one rule for the whole
// org-dashboard surface — an error names what happened, in the reader's
// terms, and carries the control that fixes it. No API enum ever reaches a
// screen.
//
// `fetchJson`/`fetchVoid` (api/client.ts) throw `Error(message)` where
// `message` is either already a human sentence — some endpoints set their own
// `mapError` (e.g. billing's 403 copy) — or a raw wire code straight off the
// JSON body (`authentication_failed`, `not_found`, …) for endpoints that never
// anticipated a screen rendering it verbatim. Before this, the org dashboard
// rendered `authentication_failed` as body copy where metrics belong. This
// maps the known raw codes, and for anything unrecognised shows a generic
// human sentence while logging the real code to the console — never printing
// it — so a new backend error code fails safe instead of leaking through.
import React from 'react';
import { Button } from '@landfall/warroom-ui';
import { orgHost } from '../../host';

/** Raw wire codes this surface knows how to translate. */
const KNOWN_CODES: Record<string, string> = {
  authentication_failed: 'Your session has expired.',
  not_found: 'That could not be found.',
  forbidden: 'You do not have access to this.',
};

/** `snake_case`, no spaces/punctuation — the shape of a raw API error code, as
 * opposed to an already-human sentence some endpoints' own `mapError` builds
 * (e.g. "You must be a billing admin to manage billing."). */
function looksLikeRawCode(message: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(message);
}

/** What `fetchJson` says when the edge answered with a bare status and no body:
 * Caddy's rate-limit 429 and its 502/503/504 while the app restarts. */
function bareStatus(message: string): number | null {
  const m = /^Request failed \((\d{3})\)$/.exec(message);
  return m ? Number(m[1]) : null;
}

function isNetworkFailure(message: string): boolean {
  return /failed to fetch|networkerror|load failed/i.test(message);
}

/**
 * Issue #986: `NotFoundException(\`Organization not found: ${slug}\`)` is an
 * internal pre-tenant-resolution message thrown from ~20 places across
 * `apps/core-api` — grammatically sentence-shaped (capitalized, punctuated),
 * so it slipped past `looksLikeRawCode` and rendered verbatim, slug and all,
 * on the Members and Security & SSO tabs. It was never meant for a screen —
 * treat it the same as the generic `not_found` wire code rather than relying
 * on every future call site to remember not to leak it.
 */
function isOrganizationNotFound(message: string): boolean {
  return /^Organization not found:/i.test(message);
}

function rawMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True only for the uniform 401 the whole API returns for an expired/absent/
 * revoked session (`{ error: 'authentication_failed' }` — see every guard in
 * `apps/core-api`). Every other failure gets the generic mapping below. */
export function isSessionExpired(error: unknown): boolean {
  return rawMessage(error) === 'authentication_failed';
}

/** A human sentence for any caught API error. `fallback` is what an
 * unrecognised raw code degrades to (the code itself goes to the console,
 * never the screen). */
export function humanizeApiError(error: unknown, fallback: string): string {
  const message = rawMessage(error);
  if (KNOWN_CODES[message]) return KNOWN_CODES[message];
  if (isNetworkFailure(message)) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  const status = bareStatus(message);
  if (status === 429) return 'Landfall is busy right now. This will load again in a moment.';
  if (status === 502 || status === 503 || status === 504) {
    return 'Landfall is briefly unavailable. This will load again in a moment.';
  }
  if (isOrganizationNotFound(message)) {
    console.error('Unrecognised organization-not-found leak:', message);
    return "This organization's settings could not be loaded.";
  }
  if (looksLikeRawCode(message)) {
    console.error('Unrecognised API error code:', message);
    return fallback;
  }
  return message; // already a human sentence
}

/** Where "Sign in" goes from an error branch — the current page, so
 * authenticating returns the reader exactly here. */
function signInAgain(): void {
  // The host knows where "sign in again" goes (P3b): the web to its sign-in
  // page carrying the current address, the Edge panel to the daemon's
  // browser handoff.
  orgHost().onSessionExpired();
}

/** The uniform "your session expired" notice + the control that fixes it. */
export function SessionExpiredNotice({ what = 'this page' }: { what?: string }): React.ReactElement {
  return (
    <div className="ds-error" style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
      <span>Your session has expired.</span>
      <span>Sign in again to see {what}.</span>
      <Button variant="primary" small onClick={signInAgain}>
        Sign in
      </Button>
    </div>
  );
}

/**
 * Drop-in error branch for a TanStack Query `isError` state (or any caught
 * error): session-expired gets the notice + control above, everything else
 * gets a humanized sentence — never the raw code.
 */
export function ApiErrorNotice({
  error,
  fallback,
  what,
}: {
  error: unknown;
  fallback: string;
  what?: string;
}): React.ReactElement {
  if (isSessionExpired(error)) return <SessionExpiredNotice what={what} />;
  return <div className="ds-error">{humanizeApiError(error, fallback)}</div>;
}

/** A row of skeleton bars — loading states render shape, never placeholder
 * words that could be mistaken for a real value. */
export function SkeletonLines({ count = 2 }: { count?: number }): React.ReactElement {
  return (
    <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            height: 14,
            borderRadius: 6,
            background: 'var(--hair)',
            width: i === count - 1 ? '60%' : '100%',
          }}
        />
      ))}
    </div>
  );
}
