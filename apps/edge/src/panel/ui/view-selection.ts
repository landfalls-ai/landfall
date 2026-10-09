// view-selection.ts — which top-level screen the panel shows
// (specs/20260914-090029-edge-desktop-parity, T019/T020; panel-navigation §7).
//
// Extracted from `App.tsx` so the rule is a pure function a spec can drive
// with fixture sessions rather than something only reachable through a
// mounted tree with a live daemon behind it. The ORDER of the three branches
// is the rule, and it is deliberately signed-in-state FIRST: a session that
// flips to `signedIn: false` mid-run (revoked, expired, signed out elsewhere)
// lands on Welcome on the very next poll, never on stale org content
// (spec US1 scenarios 3–4, FR-003). The one exception is a room already
// joined by direct link, which needs no account at all (FR-008) and so
// keeps the shell in guest mode whatever the org session says.

export type PanelView = 'welcome' | 'org-picker' | 'shell';

export interface ViewInputs {
  /** The org session as the daemon last reported it. */
  orgSession: { signedIn: boolean; orgSlug?: string };
  /** Whether a war room is open (a frame exists) — by `/j/<code>` link or by
   * opening an incident from the dashboard. */
  joined: boolean;
  /** Where the person asked to go. Attach is machine-level (FR-008: a guest
   * can attach a harness; the menu's ⌘8 is enabled signed out), and so is
   * the app's own Settings page (Settings… ⌘,: launch at login, the control
   * plane, Remove Landfall Edge… — FR-009's "machine-level settings stay
   * available regardless of sign-in"; found live 2026-09-14, T094), so
   * asking for either opens the shell in guest mode rather than staying on
   * Welcome. */
  destinationPage?: string;
}

/**
 *   'welcome'    — nobody is signed in and no incident is open. One clear
 *                  action (sign in), plus the join-by-link path FR-008 still
 *                  guarantees works with no account at all.
 *   'org-picker' — signed in, no organization chosen, and NOT already
 *                  mid-incident. `orgSignIn()`'s own v1 policy (main.ts)
 *                  never auto-picks among several orgs, so this is the one
 *                  state a plain sign-in can leave someone in. Mandatory: it
 *                  has no dismiss (`OrgSwitcher` page mode).
 *   'shell'      — everything else: a chosen org, OR no org needed because a
 *                  direct `/j/<code>` link already did the joining
 *                  (quickstart.md's "signed in AND mid-incident via a direct
 *                  link simultaneously" edge case takes this path precisely
 *                  because `!joined` is false).
 */
export function selectView({ orgSession, joined, destinationPage }: ViewInputs): PanelView {
  if (joined) return 'shell';
  if (destinationPage === 'attach' || destinationPage === 'app-settings') return 'shell';
  if (!orgSession.signedIn) return 'welcome';
  if (!orgSession.orgSlug) return 'org-picker';
  return 'shell';
}
