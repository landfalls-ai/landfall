// The `returnTo` guard rail (feature 048).
//
// `App.tsx`'s route guard sends a signed-out visitor to the onboarding entry
// carrying `?returnTo=<pathname+search>` (`href.signIn`), so that following a
// deep link — an incident invite, a status page — authenticates and then lands
// where they were actually going, rather than dumping them on the dashboard to
// find it again. `OnboardingFlow` consumes it on a successful entry.
//
// It lives in its own module, free of imports, for two reasons: it is pure, and
// keeping it out of `OnboardingFlow.tsx` means its tests don't drag the page's
// whole module graph (and `api/client.ts`'s `import.meta`) into Jest.

/**
 * The destination this visitor originally asked for, or `null` to fall back to
 * the organization's dashboard.
 *
 * Two things this deliberately does NOT trust:
 *
 *  1. THE VALUE'S SHAPE. `returnTo` arrives in the URL, so it is attacker-
 *     supplied no matter who wrote the link, on the one page guaranteed to be
 *     reachable while signed out. Only a same-origin path is honoured: it must
 *     begin with a single `/`, and `//evil.example` (protocol-relative, which
 *     navigates OFF-origin) and any backslash (browsers normalise `\` to `/`)
 *     are refused. Anything else is dropped silently — a bad `returnTo` is not
 *     worth an error screen.
 *
 *  2. THE ORGANIZATION IT NAMES. A session is pinned to exactly ONE
 *     organization (feature 045), so a link to org B followed by a sign-in to
 *     org A must not be followed: every request on that page would fail and the
 *     person would be looking at a broken screen for an organization they are
 *     not in. Honoured only when the destination's `slug` matches the
 *     organization actually being entered.
 *
 * @param enteringSlug the organization this sign-in actually landed in
 * @param search       the current `window.location.search`
 * @param origin       the current `window.location.origin`
 */
export function safeReturnTo(enteringSlug: string, search: string, origin: string): string | null {
  try {
    const raw = new URLSearchParams(search).get('returnTo');
    if (!raw) return null;
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
    const target = new URL(raw, origin);
    if (target.origin !== origin) return null;
    // `/cli-auth` is deliberately org-agnostic (features 043/086): the org a
    // CLI session is minted for comes from the URL's own `org` param or the
    // signed-in session's own pin, resolved server-side at handoff time — not
    // from whichever organization this particular sign-in happened to enter.
    // A multi-org account can pick any of its orgs here without that choice
    // ever needing to match. Every other destination still requires a match.
    if (target.pathname === '/cli-auth') return raw;
    // The destination names its organization either as `?slug=…` (the query
    // routes) or as an `/o/:slug/…` path (workspaceUrl + share links).
    const pathSlug = target.pathname.match(/^\/o\/([a-z0-9][a-z0-9-]*)(?:\/|$)/)?.[1] ?? null;
    const targetSlug = target.searchParams.get('slug') ?? pathSlug;
    return targetSlug === enteringSlug ? raw : null;
  } catch {
    return null;
  }
}
